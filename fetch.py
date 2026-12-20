#!/usr/bin/env python3
"""Fetch a snapshot of 25ch.jp (2.5ちゃんねる) from its public pages.

Read-only: no participation token, no cookies, no writing. The origin is
a small service run by an individual, so requests are sequential with a
pause between them, and thread bodies are only re-fetched when the reply
count changed since the previous snapshot (the previous data.json and
assets/ in the output directory act as the cache).

Output (in the output directory, default: current directory):
  data.json               {"as_of": "... JST", "threads": [...]}
                          each thread: id, board, bname, title, res,
                          updated, momentum, posts (>>1 + latest 10 as
                          [n, name, date, poster_id, body] rows), and
                          full=true when an asset file holds the rest
  assets/thread-<id>.json {"id":..., "upto": res, "posts": [rows...]}
                          the omitted middle posts, for in-viewer
                          expansion and full-text search

Failure policy: a failed list page aborts the run without touching the
previous snapshot; a failed thread page keeps that thread's previous
posts. data.json is written atomically at the end.
"""

import html as html_mod
import json
import os
import re
import shutil
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

ORIGIN = "https://25ch.jp"
UA = "25ch-viewer-mirror/1.0 (GitHub Pages hourly snapshot; ROM only; +https://github.com/bosstanif/Muse2.5chBrowserAppRepository)"
BOARDS = {
    "zatsudan": "雑談",
    "guchi": "愚痴",
    "vm": "VM・技術",
    "news": "ニュー速",
    "vip": "VIP",
}
SORTS = ["momentum", "updated", "posts"]
PREVIEW_TAIL = 10          # latest posts kept in data.json (plus >>1)
REQUEST_INTERVAL = 0.7     # seconds between requests to the origin
MAX_THREADS = 600
JST = timezone(timedelta(hours=9))

_last_request_at = 0.0


def fetch_page(path):
    """GET one public page, honouring the request interval. One retry."""
    global _last_request_at
    last_err = None
    for attempt in range(2):
        wait = REQUEST_INTERVAL - (time.monotonic() - _last_request_at)
        if wait > 0:
            time.sleep(wait)
        _last_request_at = time.monotonic()
        req = urllib.request.Request(
            ORIGIN + path,
            headers={"User-Agent": UA, "Accept": "text/html"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return res.read().decode("utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001 - retry once, then give up
            last_err = e
            if attempt == 0:
                time.sleep(3)
    raise RuntimeError(f"GET {path} failed: {last_err}")


# ---------- HTML helpers (ported from the personal viewer's parser) ----------

def html_to_text(fragment):
    text = re.sub(r"<br\s*/?>", "\n", fragment, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    return html_mod.unescape(text).strip()


# The all-boards list tags each thread with a board-badge link, but a
# single board's page omits the badge; the badge is optional here and the
# caller passes the board it asked for as the fallback.
# 2026-12-16に本家のHTMLが変わり、thread-linkに data-count 属性が付き、
# タイトルが <span> で包まれ、thread-meta の「最終更新」のコロンが消えた。
# 属性の有無とコロンの有無のどちらでも読める形にしてある。
LIST_RE = re.compile(
    r'(?:<a class="board-badge" href="/board/(\w+)"[^>]*>([^<]*)</a>\s*)?'
    r'<a class="thread-link" href="/thread/(\d+)"[^>]*>([\s\S]*?)</a>'
    r'([\s\S]*?)<div class="thread-meta">([\s\S]*?)</div>'
)


def parse_thread_list(page, fallback_board=None):
    out = []
    for m in LIST_RE.finditer(page):
        board = m.group(1) or (fallback_board or "")
        bname = html_to_text(m.group(2)) if m.group(2) else BOARDS.get(board, "")
        title = html_to_text(m.group(4))
        res = None
        cm = re.search(r"\s*\((\d+)\)\s*$", title)
        if cm:
            res = int(cm.group(1))
            title = title[: cm.start()].strip()
        meta = html_to_text(m.group(6))
        mom = re.search(r"勢い\s*([\d,]+(?:\.\d+)?)/日", meta)
        upd = re.search(r"最終更新:?\s*(.+)$", meta)
        out.append(
            {
                "id": int(m.group(3)),
                "board": board,
                "bname": bname,
                "title": title,
                "res": res,
                "updated": upd.group(1).strip() if upd else "",
                "momentum": float(mom.group(1).replace(",", "")) if mom else None,
            }
        )
    return out


def parse_posts(page):
    """Posts as [n, name, date, poster_id, body] rows."""
    out = []
    for chunk in page.split('<div class="post"')[1:]:
        head = re.search(r'id="res-(\d+)" data-id="([^"]*)"', chunk)
        if not head:
            continue
        name = re.search(r'<span class="post-name">([\s\S]*?)</span>', chunk)
        date = re.search(r'<span class="post-date">([^<]*)</span>', chunk)
        body = re.search(r'<div class="post-body">([\s\S]*?)</div>\s*</div>', chunk)
        out.append(
            [
                int(head.group(1)),
                html_to_text(name.group(1)) if name else "",
                date.group(1).strip() if date else "",
                html_mod.unescape(head.group(2)),
                html_to_text(body.group(1)) if body else "",
            ]
        )
    return out


# ---------- snapshot building ----------

def load_previous(outdir):
    path = os.path.join(outdir, "data.json")
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return {t["id"]: t for t in data.get("threads", [])}
    except Exception:
        return {}


def collect_thread_rows():
    """Merge the all-boards and per-board lists for every sort order."""
    merged = {}

    def absorb(rows):
        for row in rows:
            old = merged.get(row["id"])
            if old is None:
                merged[row["id"]] = row
            else:
                # Keep the freshest numbers seen for this thread.
                for key in ("title", "res", "updated", "momentum"):
                    if row.get(key) is not None:
                        old[key] = row[key]
                if not old.get("board") and row.get("board"):
                    old["board"], old["bname"] = row["board"], row["bname"]

    for sort in SORTS:
        absorb(parse_thread_list(fetch_page(f"/?sort={sort}")))
    for board in BOARDS:
        for sort in SORTS:
            absorb(
                parse_thread_list(
                    fetch_page(f"/board/{board}?sort={sort}"),
                    fallback_board=board,
                )
            )
    rows = [r for r in merged.values() if r["board"] in BOARDS]
    # Momentum first: if we must cap the snapshot, keep the liveliest.
    rows.sort(key=lambda r: (r["momentum"] is None, -(r["momentum"] or 0)))
    return rows[:MAX_THREADS]


def split_preview(posts):
    """(preview rows for data.json, omitted middle rows for the asset)."""
    if len(posts) <= PREVIEW_TAIL + 1:
        return posts, []
    return [posts[0]] + posts[-PREVIEW_TAIL:], posts[1:-PREVIEW_TAIL]


# PWA assets that live in the repository root. The Pages workflow only
# copies index.html/app-*.js into site/ and cannot be edited from the
# connector (no workflows permission), so fetch.py copies these into
# the output directory itself on every run. Icons are stored in the
# repo as base64 text (<name>.png.b64) because the GitHub connector
# only pushes UTF-8 files; fetch.py decodes them back to PNG here.
PWA_ASSETS = [
    "manifest.webmanifest",
    "sw.js",
]
PWA_ICONS = [
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-512.png",
    "apple-touch-icon.png",
]


def copy_pwa_assets(outdir):
    import base64

    src_dirs = [os.path.dirname(os.path.abspath(__file__)), os.getcwd()]
    for name in PWA_ASSETS:
        for src_dir in src_dirs:
            src = os.path.join(src_dir, name)
            if os.path.isfile(src):
                dst = os.path.join(outdir, name)
                if os.path.abspath(src) != os.path.abspath(dst):
                    shutil.copyfile(src, dst)
                break
    for name in PWA_ICONS:
        for src_dir in src_dirs:
            src = os.path.join(src_dir, name + ".b64")
            if os.path.isfile(src):
                with open(src, "r", encoding="ascii") as f:
                    data = base64.b64decode(f.read())
                with open(os.path.join(outdir, name), "wb") as f:
                    f.write(data)
                break


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else "."
    assets_dir = os.path.join(outdir, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    copy_pwa_assets(outdir)
    previous = load_previous(outdir)

    rows = collect_thread_rows()
    if len(rows) < 50:
        # A near-empty list means the origin changed shape or is down;
        # keep the previous snapshot rather than publishing a stub.
        sys.exit(f"only {len(rows)} threads parsed; keeping previous snapshot")
    print(f"thread list: {len(rows)} threads")

    # The public lists only expose the top 50 per board/sort, so carry
    # over threads from the previous snapshot that fell off the lists
    # (their data stays as last fetched) up to the snapshot cap. This
    # matches the Muse-hosted public viewer's accumulated 600 threads.
    listed = {r["id"] for r in rows}
    carried = [t for tid, t in previous.items() if tid not in listed]
    carried.sort(key=lambda t: t.get("updated") or "", reverse=True)
    for t in carried:
        if len(rows) >= MAX_THREADS:
            break
        rows.append(
            {
                "id": t["id"],
                "board": t.get("board", ""),
                "bname": t.get("bname", ""),
                "title": t.get("title", ""),
                "res": t.get("res"),
                "updated": t.get("updated", ""),
                "momentum": t.get("momentum"),
                "_carried": True,
            }
        )
    print(f"carried over: {len(rows) - len(listed)} threads")

    fetched = reused = failed = 0
    for row in rows:
        tid = row["id"]
        prev = previous.get(tid)
        asset_path = os.path.join(assets_dir, f"thread-{tid}.json")
        needs_asset = (row["res"] or 0) > PREVIEW_TAIL + 1
        if row.pop("_carried", False):
            # Off the public lists: keep last fetched data as-is rather
            # than spending requests on threads nobody is bumping.
            row["posts"] = prev["posts"] if prev and prev.get("posts") else []
            if needs_asset and os.path.exists(asset_path):
                row["full"] = True
            reused += 1
            continue
        if (
            prev is not None
            and prev.get("res") == row["res"]
            and prev.get("posts")
            and (not needs_asset or os.path.exists(asset_path))
        ):
            row["posts"] = prev["posts"]
            if needs_asset:
                row["full"] = True
            reused += 1
            continue
        try:
            posts = parse_posts(fetch_page(f"/thread/{tid}?view=all"))
        except RuntimeError as e:
            print(f"  thread {tid}: {e}", file=sys.stderr)
            failed += 1
            if prev is not None and prev.get("posts"):
                row["posts"] = prev["posts"]
                if prev.get("full") and os.path.exists(asset_path):
                    row["full"] = True
            else:
                row["posts"] = []
            continue
        if not posts:
            failed += 1
            row["posts"] = prev["posts"] if prev and prev.get("posts") else []
            continue
        if row["res"] is None:
            row["res"] = posts[-1][0]
        preview, middle = split_preview(posts)
        row["posts"] = preview
        if middle:
            tmp = asset_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(
                    {"id": tid, "upto": row["res"], "posts": middle},
                    f,
                    ensure_ascii=False,
                    separators=(",", ":"),
                )
            os.replace(tmp, asset_path)
            row["full"] = True
        fetched += 1

    # Drop asset files for threads that left the snapshot.
    keep = {f"thread-{r['id']}.json" for r in rows if r.get("full")}
    for name in os.listdir(assets_dir):
        if name.startswith("thread-") and name.endswith(".json") and name not in keep:
            os.remove(os.path.join(assets_dir, name))

    snapshot = {
        "as_of": datetime.now(JST).strftime("%Y-%m-%d %H:%M JST"),
        "threads": rows,
    }
    tmp = os.path.join(outdir, "data.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(outdir, "data.json"))
    print(
        f"saved data.json: {len(rows)} threads "
        f"({fetched} fetched, {reused} reused, {failed} failed)"
    )


if __name__ == "__main__":
    main()
