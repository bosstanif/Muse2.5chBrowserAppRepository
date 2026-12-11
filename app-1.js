/* 25ch viewer app, part 1 of 2 (plain scripts sharing one global
   scope, loaded in order by index.html; split at a top-level
   boundary only -- each <script> is parsed separately). */

var DATA = { as_of: "", threads: [] };
/* Mirror build: the snapshot lives in data.json next to this file and is
   refreshed hourly by GitHub Actions (see fetch.py). The viewer code
   below is the same as the Muse-hosted public version; it only starts
   once the snapshot has loaded. */
/* snapshot preview posts are stored compactly as [n, name, date, pid, body]
   rows (every listed thread carries its body); expand to objects for use.
   NOTE: everything below is top-level on purpose. The app is split into
   app-1.js / app-2.js at a top-level boundary for upload size; each
   <script> is parsed separately, so never split mid-function. Only
   expandSnapshotPosts() + initViewer() run after data.json loads. */
function expandSnapshotPosts(){
  DATA.threads.forEach(function(t){
    if(t.posts) t.posts = t.posts.map(function(r){
      return { n:r[0], name:r[1], date:r[2], pid:r[3], body:r[4] };
    });
  });
}
var PAGE_SIZE = 50;      /* ページ送り／「もっと読む」の継ぎ足し単位 */
var LIST_INITIAL = 100;  /* スレ一覧のデフォルト表示件数 */
var state = { titleQ:"", wordQ:"", board:"all", sort:"momentum", page:1, openId:null, view:"all" };
var screen = "list"; /* "list" | "search" | "settings" (bottom menu) */
var screenScroll = { list:0, search:0, settings:0 };
var hotHidden = false;       /* 🔥話題のスレ folded */
var historySort = "count";   /* "count" | "recent" */
var lastListTotal = 0;       /* filtered count, for the list seekbar label */

/* thread screen: anchor hierarchy + expand omitted posts (bundled snapshot assets) */
var threadMode = "tree"; /* "tree" | "flat" */
var POST_PAGE_SIZE = 50;
var threadPage = 0;      /* 0-based page of 50 posts in the thread screen */
var expandedFull = {};   /* threadId -> true when showing all posts */
var fullState = {};      /* threadId -> "loading" | "done" | "error" */
var collapsedPosts = {}; /* "threadId:n" -> true when subtree folded */
var lastThreadBtn = null;
var tvScrollReset = false;
var tvSearchQ = "";     /* in-thread search term (highlight + hit cycling) */
var tvHitIndex = -1;    /* current hit in the cycle, -1 = none yet */
var tvJumpPost = null;  /* {threadId,n,term} hit post to outline */
var tvUnreadAfter = null; /* post num after which the ▼ここから未読 line sits */
var tvCurrentNum = 1;   /* post at the top of the thread screen (seekbar) */
var tvPendingScroll = null; /* {type:"bottom"} | {type:"post",n} after render */
var openSnapshot = null; /* history/read state at open (履歴に残さずにもどる) */
var readPosSuppressUntil = 0; /* ignore scroll-driven readPos while jumping */
var pendingThreadAbone = null; /* threadId awaiting abone check in thread view */
var museLocked = false; /* lock the うちのMuse name against edits / search side effects */
var fullLoadPromises = {}; /* threadId -> Promise<boolean> */
var corpusLoadPromise = null;
var corpusProgress = { done:0, total:0 };
var searchLoading = false;
var searchRunToken = 0;
var aboneChecking = false;

/* keyword presets: user-editable, kept via URL hash / export file */
var DEFAULT_KEYWORDS = ["うち", "みんな", "今日"];
var OLD_DEFAULT_KEYWORD_SETS = [["音楽", "DTM", "しりとり"], ["禿同", "ワロタ", "kwsk"]];
var keywords = DEFAULT_KEYWORDS.slice();
var editingKeywordIndex = -1; /* -1 = adding a new keyword */

/* favorites + viewing history: personal settings, kept via URL hash / export file */
var favorites = {};    /* threadId -> true */
var favOrder = [];     /* favorite threadIds in manual (drag) order */
var readPos = {};      /* threadId -> last read post num (resume position) */
var viewCounts = {};   /* threadId -> times opened in this tab */
var lastViewedSeq = {};/* threadId -> sequence number of last open */
var viewSeq = 0;
function isFav(id){ return !!favorites[id]; }
function favCount(){ return Object.keys(favorites).length; }
function historyCount(){ return Object.keys(viewCounts).length; }
function favBtnHtml(t, inThreadView){
  var on = isFav(t.id);
  return '<button type="button" class="fav-btn' + (on ? " on" : "")
    + '" data-fav="' + t.id + '" aria-pressed="' + on + '"'
    + (inThreadView ? ' data-focus-key="fav-tv"' : "")
    + ' aria-label="スレ「' + esc(trunc(t.title, 30)) + '」を'
    + (on ? 'お気に入りから外す' : 'お気に入りに追加') + '"'
    + ' title="' + (on ? 'お気に入りから外す' : 'お気に入りに追加') + '">'
    + '<span class="fav-ic" aria-hidden="true">' + (on ? "★" : "☆") + '</span>'
    + '<span class="fav-txt">' + (on ? " お気に入り中" : " お気に入り") + '</span></button>';
}

/* abone (NG): personal settings, kept via URL hash / export file */
var ngRules = []; /* [{type:"id"|"name"|"title"|"word"|"thread", value:string, title?:string}] personal, not shared */
var aboneVersion = 0; /* bumped whenever NG rules / chain change (cache key) */
var aboneOpts = { transparent:false, chain:false };
var aboneMenu = null; /* {threadId, n} */
var ngType = "id";
var lastAddedRule = null;
var toastTimer = null;
var toastUndoAction = null;
var toastKind = null;

/* ---- settings: URL hash embed + export/import (personal, not shared) ---- */
var SETTINGS_APP = "25ch-viewer";
var syncTimer = null;
var lastSyncedHash = null;

function collectReadPos(){
  var ids = Object.keys(readPos).filter(function(id){ return readPos[id] > 0; });
  ids.sort(function(a, b){
    return (lastViewedSeq[b] || 0) - (lastViewedSeq[a] || 0);
  });
  var out = {};
  ids.slice(0, 800).forEach(function(id){ out[id] = readPos[id]; });
  return out;
}
function collectSettings(){
  var hist = {};
  Object.keys(viewCounts).forEach(function(id){
    hist[id] = [viewCounts[id], lastViewedSeq[id] || 0];
  });
  var nameEl = document.getElementById("museName");
  return {
    app: SETTINGS_APP, version: 1,
    favorites: favOrder.filter(function(id){ return favorites[id]; })
      .concat(Object.keys(favorites).map(Number).filter(function(id){
        return favOrder.indexOf(id) < 0;
      })),
    history: hist, viewSeq: viewSeq,
    ngRules: ngRules.map(function(r){
      var o = { type: r.type, value: r.value };
      if(r.title) o.title = r.title;
      return o;
    }),
    abone: { transparent: !!aboneOpts.transparent, chain: !!aboneOpts.chain },
    keywords: keywords.slice(),
    museName: nameEl ? nameEl.value.trim() : "",
    museLocked: !!museLocked,
    expanded: Object.keys(expandedFull).filter(function(id){ return expandedFull[id]; })
      .map(Number).sort(function(a,b){ return a - b; }),
    readPos: collectReadPos(),
    prefs: { view: state.view, board: state.board, sort: state.sort,
             threadMode: threadMode, hotHidden: !!hotHidden,
             histSort: historySort }
  };
}
function keywordsAreDefault(list){
  return Array.isArray(list) && list.length === DEFAULT_KEYWORDS.length
    && list.every(function(w, i){ return w === DEFAULT_KEYWORDS[i]; });
}
function settingsIsEmpty(s){
  return !s.favorites.length && !Object.keys(s.history).length
    && !s.ngRules.length && !s.museName && !s.museLocked
    && !(s.expanded && s.expanded.length) && keywordsAreDefault(s.keywords)
    && !Object.keys(s.readPos || {}).length
    && !s.abone.transparent && !s.abone.chain
    && s.prefs.view === "all" && s.prefs.board === "all"
    && s.prefs.sort === "momentum" && s.prefs.threadMode === "tree"
    && !s.prefs.hotHidden && s.prefs.histSort === "count";
}
function encodeSettings(s){
  return btoa(unescape(encodeURIComponent(JSON.stringify(s))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeSettings(code){
  var b64 = String(code).replace(/-/g, "+").replace(/_/g, "/");
  while(b64.length % 4) b64 += "=";
  return JSON.parse(decodeURIComponent(escape(atob(b64))));
}
function validId(v){
  v = Number(v);
  return (isFinite(v) && v > 0 && Math.floor(v) === v && v < 1e9) ? v : null;
}
function sanitizeSettings(raw){
  if(!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if(raw.app && raw.app !== SETTINGS_APP) return null;
  if(raw.version && Number(raw.version) > 1) return null;
  var s = { favorites: [], history: {}, viewSeq: 0, ngRules: [],
    abone: { transparent: false, chain: false }, museName: "",
    museLocked: false, expanded: [], readPos: {},
    keywords: DEFAULT_KEYWORDS.slice(),
    prefs: { view: "all", board: "all", sort: "momentum", threadMode: "tree",
             hotHidden: false, histSort: "count" } };
  if(Array.isArray(raw.favorites)){
    raw.favorites.slice(0, 2000).forEach(function(v){
      var id = validId(v);
      if(id && s.favorites.indexOf(id) < 0) s.favorites.push(id);
    });
  }
  if(raw.history && typeof raw.history === "object"){
    Object.keys(raw.history).slice(0, 2000).forEach(function(k){
      var id = validId(k);
      if(!id) return;
      var row = raw.history[k], count, seq;
      if(Array.isArray(row)){ count = Number(row[0]); seq = Number(row[1]); }
      else if(row && typeof row === "object"){
        count = Number(row.count); seq = Number(row.seq);
      } else { count = Number(row); seq = 0; }
      if(!(count > 0)) return;
      count = Math.min(100000, Math.floor(count));
      seq = seq > 0 ? Math.floor(seq) : 0;
      s.history[id] = [count, seq];
      if(seq > s.viewSeq) s.viewSeq = seq;
    });
  }
  if(Number(raw.viewSeq) > s.viewSeq)
    s.viewSeq = Math.floor(Number(raw.viewSeq));
  if(raw.readPos && typeof raw.readPos === "object"){
    Object.keys(raw.readPos).slice(0, 2000).forEach(function(k){
      var id = validId(k), num = validId(raw.readPos[k]);
      if(id && num) s.readPos[id] = num;
    });
  }
  if(Array.isArray(raw.ngRules)){
    raw.ngRules.slice(0, 2000).forEach(function(r){
      if(!r || typeof r !== "object") return;
      if(["id","name","title","word","thread"].indexOf(r.type) < 0) return;
      var value = String(r.value == null ? "" : r.value).trim().slice(0, 200);
      if(r.type === "id") value = value.replace(/^ID:/i, "").trim();
      if(!value) return;
      if(r.type === "thread" && !validId(value)) return;
      for(var i = 0; i < s.ngRules.length; i++)
        if(s.ngRules[i].type === r.type && s.ngRules[i].value === value) return;
      var rule = { type: r.type, value: value };
      if(r.title) rule.title = String(r.title).slice(0, 300);
      s.ngRules.push(rule);
    });
  }
  if(raw.abone && typeof raw.abone === "object"){
    s.abone.transparent = !!raw.abone.transparent;
    s.abone.chain = !!raw.abone.chain;
  }
  if(typeof raw.museName === "string")
    s.museName = raw.museName.trim().slice(0, 100);
  s.museLocked = !!raw.museLocked;
  if(Array.isArray(raw.expanded)){
    raw.expanded.slice(0, 2000).forEach(function(v){
      var id = validId(v);
      if(id && s.expanded.indexOf(id) < 0) s.expanded.push(id);
    });
  }
  if(Array.isArray(raw.keywords)){
    s.keywords = [];
    raw.keywords.slice(0, 30).forEach(function(v){
      var w = String(v == null ? "" : v).trim().slice(0, 50);
      if(!w) return;
      var dup = s.keywords.some(function(x){
        return x.toLowerCase() === w.toLowerCase();
      });
      if(!dup) s.keywords.push(w);
    });
    if(OLD_DEFAULT_KEYWORD_SETS.some(function(old){
        return s.keywords.length === old.length
          && s.keywords.every(function(w, i){ return w === old[i]; });
      }))
      s.keywords = DEFAULT_KEYWORDS.slice();
  }
  if(raw.prefs && typeof raw.prefs === "object"){
    if(["all","fav","history"].indexOf(raw.prefs.view) >= 0)
      s.prefs.view = raw.prefs.view;
    if(BOARDS.some(function(p){ return p[0] === raw.prefs.board; }))
      s.prefs.board = raw.prefs.board;
    if(SORTS.some(function(p){ return p[0] === raw.prefs.sort; }))
      s.prefs.sort = raw.prefs.sort;
    if(raw.prefs.threadMode === "flat" || raw.prefs.threadMode === "tree")
      s.prefs.threadMode = raw.prefs.threadMode;
    s.prefs.hotHidden = !!raw.prefs.hotHidden;
    if(raw.prefs.histSort === "count" || raw.prefs.histSort === "recent")
      s.prefs.histSort = raw.prefs.histSort;
  }
  return s;
}
function applySettings(s){
  favorites = {};
  favOrder = s.favorites.slice();
  s.favorites.forEach(function(id){ favorites[id] = true; });
  readPos = {};
  Object.keys(s.readPos || {}).forEach(function(id){
    readPos[id] = s.readPos[id];
  });
  hotHidden = !!s.prefs.hotHidden;
  historySort = s.prefs.histSort || "count";
  viewCounts = {}; lastViewedSeq = {};
  Object.keys(s.history).forEach(function(id){
    viewCounts[id] = s.history[id][0];
    lastViewedSeq[id] = s.history[id][1];
  });
  viewSeq = s.viewSeq;
  ngRules = s.ngRules;
  aboneVersion++;
  aboneOpts = { transparent: s.abone.transparent, chain: s.abone.chain };
  expandedFull = {};
  (s.expanded || []).forEach(function(id){ expandedFull[id] = true; });
  museLocked = !!s.museLocked;
  pendingThreadAbone = null;
  tvUnreadAfter = null;
  openSnapshot = null;
  keywords = (Array.isArray(s.keywords) ? s.keywords : DEFAULT_KEYWORDS).slice();
  editingKeywordIndex = -1;
  var kwEdit = document.getElementById("keywordEdit");
  if(kwEdit) kwEdit.hidden = true;
  var kwToggle = document.getElementById("keywordAddToggle");
  if(kwToggle) kwToggle.setAttribute("aria-expanded", "false");
  state.view = s.prefs.view;
  state.board = s.prefs.board;
  state.sort = s.prefs.sort;
  threadMode = s.prefs.threadMode;
  state.page = 1; state.openId = null;
  aboneMenu = null; lastAddedRule = null;
  var nameEl = document.getElementById("museName");
  if(nameEl) nameEl.value = s.museName;
  renderMuseLock();
}
function renderMuseLock(){
  var input = document.getElementById("museName");
  var btn = document.getElementById("museLock");
  var status = document.getElementById("museStatus");
  if(input) input.readOnly = !!museLocked;
  if(btn){
    btn.textContent = museLocked ? "ロック中" : "ロック";
    btn.classList.toggle("on", !!museLocked);
    btn.setAttribute("aria-pressed", museLocked ? "true" : "false");
    btn.title = museLocked ? "ロックを外して名前を変更する" : "名前を固定する";
  }
  if(status) status.textContent = museLocked
    ? "ロック中：名前は固定されて、ワード検索でも消えないよ。"
    : "";
}
function hasPostNgRules(){
  return ngRules.some(function(r){
    return r.type === "id" || r.type === "name" || r.type === "word";
  });
}
function settingsCountsText(){
  return "お気に入り" + favCount() + "件・閲覧履歴" + historyCount()
    + "件・あぼーん" + ngRules.length + "件・キーワード" + keywords.length + "件";
}
function renderSettingsSummary(){
  var el = document.getElementById("settingsSummary");
  if(el) el.textContent = "設定の保存・復元（" + settingsCountsText() + "）";
}
function setSettingsStatus(msg){
  var el = document.getElementById("settingsStatus");
  if(el) el.textContent = msg;
}
function setUrlStatus(msg){
  var el = document.getElementById("urlStatus");
  if(el) el.textContent = msg;
}
var SETTINGS_KEY = "25ch-viewer-settings";
function syncSettingsToUrl(){
  /* Mirror build: settings live in localStorage (GitHub Pages allows
     it), so the URL stays clean. The old #s= hash form is still read
     on load, so settings links from the Muse-hosted version import. */
  var s = collectSettings();
  try{
    if(settingsIsEmpty(s)) localStorage.removeItem(SETTINGS_KEY);
    else localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    setUrlStatus("設定はこのブラウザに保存済み");
  }catch(e){
    setUrlStatus("この環境では設定を保存できなかったよ。ファイル書き出しを使ってね。");
  }
}
function loadSettingsFromStorage(){
  try{
    var raw = localStorage.getItem(SETTINGS_KEY);
    if(!raw) return false;
    var s = sanitizeSettings(JSON.parse(raw));
    if(!s) return false;
    applySettings(s);
    setUrlStatus("設定はこのブラウザに保存済み");
    return true;
  }catch(e){ return false; }
}
function syncSettingsSoon(){
  if(syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(syncSettingsToUrl, 400);
}
function loadSettingsFromHash(){
  var m = String(location.hash || "").match(/^#s=([A-Za-z0-9_-]+)$/);
  if(!m) return false;
  try{
    var s = sanitizeSettings(decodeSettings(m[1]));
    if(!s) throw new Error("bad settings");
    applySettings(s);
    lastSyncedHash = location.hash;
    setSettingsStatus("URLから設定を復元したよ（" + settingsCountsText() + "）。");
    syncSettingsToUrl();
    return true;
  }catch(e){
    setSettingsStatus("URLの設定を読み取れなかったよ。");
    return false;
  }
}
function settingsJson(){
  var s = collectSettings();
  s.exportedAt = new Date().toISOString();
  return JSON.stringify(s, null, 2);
}
function importSettingsText(text, sourceLabel){
  var s = null;
  try{ s = sanitizeSettings(JSON.parse(text)); }catch(e){ s = null; }
  if(!s){
    setSettingsStatus("設定を読み込めなかったよ。書き出したJSONファイル／文字列か確認してね。");
    return false;
  }
  applySettings(s);
  state.titleQ = ""; state.wordQ = "";
  document.getElementById("titleQ").value = "";
  document.getElementById("wordQ").value = "";
  searchRunToken++; searchLoading = false;
  render(); refreshAnchor(); syncSettingsToUrl();
  if(hasPostNgRules() || aboneOpts.chain) ensureFullCorpus();
  setSettingsStatus(sourceLabel + "から設定を読み込んだよ（"
    + settingsCountsText() + "）。");
  return true;
}
function initSettingsPanel(){
  document.getElementById("settingsExport").addEventListener("click", function(){
    try{
      var blob = new Blob([settingsJson()], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = "25ch-viewer-settings.json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
      setSettingsStatus("設定ファイルを書き出したよ。");
    }catch(e){
      document.getElementById("settingsText").value = settingsJson();
      setSettingsStatus("ファイル書き出しができなかったので、下の欄に設定を入れたよ。コピーして保存してね。");
    }
  });
  document.getElementById("settingsCopy").addEventListener("click", function(){
    var text = settingsJson();
    var box = document.getElementById("settingsText");
    box.value = text;
    function done(){
      setSettingsStatus("設定をコピーしたよ。メモなどに貼って保存してね。");
    }
    function fallback(){
      box.focus(); box.select();
      var ok = false;
      try{ ok = document.execCommand("copy"); }catch(e){ ok = false; }
      if(ok) done();
      else setSettingsStatus("下の欄に設定を入れたよ。選択してコピーしてね。");
    }
    if(navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  });
  document.getElementById("settingsFile").addEventListener("change", function(ev){
    var file = ev.target.files && ev.target.files[0];
    if(!file) return;
    var reader = new FileReader();
    reader.onload = function(){
      if(importSettingsText(String(reader.result || ""), "ファイル"))
        ev.target.value = "";
    };
    reader.onerror = function(){
      setSettingsStatus("ファイルを読めなかったよ。");
    };
    reader.readAsText(file);
  });
  document.getElementById("settingsImportText")
    .addEventListener("click", function(){
      var box = document.getElementById("settingsText");
      if(!box.value.trim()){
        box.focus();
        setSettingsStatus("貼り付け欄が空だよ。");
        return;
      }
      if(importSettingsText(box.value, "貼り付け")) box.value = "";
    });
  document.getElementById("settingsReset").addEventListener("click", function(){
    var prevSettings = collectSettings();
    applySettings(sanitizeSettings({}));
    searchRunToken++; searchLoading = false;
    state.titleQ = ""; state.wordQ = "";
    document.getElementById("titleQ").value = "";
    document.getElementById("wordQ").value = "";
    render(); refreshAnchor(); syncSettingsToUrl();
    setSettingsStatus("設定を全部リセットしたよ。");
    showToast("設定を全部リセットしたよ。", function(){
      applySettings(sanitizeSettings(prevSettings));
      render(); refreshAnchor(); syncSettingsToUrl();
      setSettingsStatus("リセット前の設定に戻したよ（"
        + settingsCountsText() + "）。");
    }, "settings");
  });
  window.addEventListener("hashchange", function(){
    if(location.hash === lastSyncedHash) return;
    if(loadSettingsFromHash()){ render(); refreshAnchor(); }
  });
}
/* ---- end settings ---- */

var BOARDS = [
  ["all","全板"],["zatsudan","雑談"],["guchi","愚痴"],["vm","VM・技術"],["news","ニュー速"],["vip","VIP"]
];
var SORTS = [["momentum","勢い順"],["updated","更新順"],["res","レス数順"]];

function esc(s){
  return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function hi(text, q){
  var e = esc(text);
  if(!q) return e;
  var pat = esc(q).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  return e.replace(new RegExp("("+pat+")","gi"), "<mark>$1</mark>");
}
function shortDate(u){
  var m = String(u||"").match(/(\d{4})\/(\d{2})\/(\d{2})\([^)]*\)\s*(\d{2}):(\d{2})/);
  return m ? (m[2]+"/"+m[3]+" "+m[4]+":"+m[5]) : String(u||"");
}
/* relative to the snapshot time (DATA.as_of), not to now */
var snapAsOfCache = null;
function snapAsOf(){
  if(snapAsOfCache === null) snapAsOfCache = parseJpDate(DATA.as_of) || 0;
  return snapAsOfCache;
}
function relText(u){
  var t = parseJpDate(u), base = snapAsOf();
  if(!t || !base) return "";
  /* pick the unit by threshold before rounding, so boundaries carry up
     (59.5分→約1時間前、23.5時間→約1日前、約12か月→約1年前) */
  var min = (base - t) / 60000;
  if(min < 0.5) return "（たった今）";
  if(min < 59.5) return "（約" + Math.max(1, Math.round(min)) + "分前）";
  var h = min / 60;
  if(h < 23.5) return "（約" + Math.round(h) + "時間前）";
  var d = h / 24;
  if(d < 29.5) return "（約" + Math.round(d) + "日前）";
  if(d < 345) return "（約" + Math.round(d / 30) + "か月前）";
  return "（約" + Math.max(1, Math.round(d / 365)) + "年前）";
}
/* same-day updates show the time only (the relative label carries the rest) */
function updatedLabel(t){
  var m = String(t.updated || "").match(
    /(\d{4})\/(\d{2})\/(\d{2})\([^)]*\)\s*(\d{2}:\d{2})/);
  var a = String(DATA.as_of || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  if(m && a && m[1] === a[1] && m[2] === a[2] && m[3] === a[3]) return m[4];
  return shortDate(t.updated);
}

/* ---- abone (NG) ---- */
function ngReason(p){
  var i, r;
  for(i=0;i<ngRules.length;i++){
    r = ngRules[i];
    if(r.type==="id" && p.pid === r.value) return "id";
  }
  var name = String(p.name || "").toLowerCase();
  var body = null;
  for(i=0;i<ngRules.length;i++){
    r = ngRules[i];
    if(r.type==="name" && name.indexOf(r.value.toLowerCase()) >= 0) return "name";
    if(r.type==="word"){
      if(body === null) body = String(p.body || "").toLowerCase();
      if(body.indexOf(r.value.toLowerCase()) >= 0) return "word";
    }
  }
  return null;
}
function anchorsHit(body, map){
  var re = />>(\d+(?:[-,]\d+)*)/g, m;
  while((m = re.exec(String(body||""))) !== null){
    var parts = m[1].split(",");
    for(var i=0;i<parts.length;i++){
      var rm = parts[i].match(/^(\d+)-(\d+)$/);
      if(rm){
        var from = Math.min(Number(rm[1]), Number(rm[2]));
        var to = Math.max(Number(rm[1]), Number(rm[2]));
        for(var k in map){
          var kn = Number(k);
          if(kn >= from && kn <= to) return true;
        }
      } else if(map[Number(parts[i])]){
        return true;
      }
    }
  }
  return false;
}
/* returns {postNum: "id"|"name"|"word"|"chain"} for posts hidden in this thread */
function aboneMap(t){
  var map = {};
  if(!ngRules.length || !t.posts) return map;
  var cache = t._aboneCache;
  if(cache && cache.version === aboneVersion
      && cache.postsLength === t.posts.length
      && cache.chain === !!aboneOpts.chain) return cache.map;
  t.posts.forEach(function(p){
    var r = ngReason(p);
    if(r) map[p.n] = r;
  });
  if(aboneOpts.chain){
    var changed = true;
    while(changed){
      changed = false;
      for(var i=0;i<t.posts.length;i++){
        var p = t.posts[i];
        if(!map[p.n] && anchorsHit(p.body, map)){
          map[p.n] = "chain";
          changed = true;
        }
      }
    }
  }
  t._aboneCache = { version:aboneVersion, postsLength:t.posts.length,
                    chain:!!aboneOpts.chain, map:map };
  return map;
}
function reasonLabel(r){
  return r==="id" ? "ID" : (r==="name" ? "名前"
    : (r==="word" ? "本文ワード" : "連鎖"));
}
function trunc(s, n){
  s = String(s||"");
  return s.length > n ? s.slice(0, n) + "…" : s;
}
function ruleLabel(r){
  if(r.type==="id") return "ID:" + r.value;
  if(r.type==="name") return "名前「" + r.value + "」";
  if(r.type==="title") return "スレタイ「" + r.value + "」";
  if(r.type==="word") return "本文「" + r.value + "」";
  return "スレ「" + trunc(r.title || r.value, 30) + "」";
}
/* the NG rule hiding this whole thread, if any (specific thread first) */
function threadNgRule(t){
  var i, r;
  for(i=0;i<ngRules.length;i++){
    r = ngRules[i];
    if(r.type==="thread" && r.value === String(t.id)) return r;
  }
  for(i=0;i<ngRules.length;i++){
    r = ngRules[i];
    if(r.type==="title"
        && t.title.toLowerCase().indexOf(r.value.toLowerCase()) >= 0) return r;
  }
  return null;
}
function refreshAnchor(){
  if(anchorStack.length) showAnchor(false);
}
function hideToast(){
  document.getElementById("aboneToast").classList.remove("show");
  toastUndoAction = null;
  toastKind = null;
  if(toastTimer){ clearTimeout(toastTimer); toastTimer = null; }
}
function showToast(msg, undoAction, kind){
  document.getElementById("aboneToastText").textContent = msg;
  toastUndoAction = undoAction || null;
  toastKind = kind || null;
  document.getElementById("aboneUndo").hidden = !toastUndoAction;
  document.getElementById("aboneToast").classList.add("show");
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}
function setAboneStatus(msg){
  document.getElementById("aboneStatus").textContent = msg;
}
/* returns true when added, "dup" when already registered, false when empty */
function addNgRule(type, value, title){
  value = String(value||"").trim();
  if(type==="id") value = value.replace(/^ID:/i, "").trim();
  if(!value) return false;
  var rule = { type:type, value:value };
  if(title) rule.title = title;
  for(var i=0;i<ngRules.length;i++){
    if(ngRules[i].type===type && ngRules[i].value===value){
      setAboneStatus(ruleLabel(rule) + " はもう登録されてるよ。");
      return "dup";
    }
  }
  ngRules.push(rule);
  aboneVersion++;
  lastAddedRule = rule;
  aboneMenu = null;
  setAboneStatus("");
  render();
  refreshAnchor();
  showToast(ruleLabel(rule) + " をあぼーんしたよ。", function(){
    removeNgRule(rule.type, rule.value);
  }, "abone");
  /* post-level NG also applies to omitted posts: load them in background */
  if(rule.type === "id" || rule.type === "name" || rule.type === "word")
    ensureFullCorpus();
  return true;
}
function removeNgRule(type, value){
  var gone = null;
  ngRules = ngRules.filter(function(r){
    if(r.type===type && r.value===value){ gone = r; return false; }
    return true;
  });
  if(gone) aboneVersion++;
  if(lastAddedRule && lastAddedRule.type===type && lastAddedRule.value===value){
    lastAddedRule = null;
    if(toastKind === "abone") hideToast();
  }
  setAboneStatus(ruleLabel(gone || {type:type, value:value}) + " のあぼーんを解除したよ。");
  render();
  refreshAnchor();
}
function renderAbonePanel(){
  var parts = ["あぼーん " + ngRules.length + "件"];
  if(aboneOpts.transparent) parts.push("透明");
  if(aboneOpts.chain) parts.push("連鎖");
  document.getElementById("aboneSummary").textContent =
    "あぼーん設定（" + parts.join("・") + "）";
  var i, els;
  els = document.querySelectorAll("[data-abone-mode]");
  for(i=0;i<els.length;i++){
    var onMode = (els[i].getAttribute("data-abone-mode")==="transparent") === aboneOpts.transparent;
    els[i].classList.toggle("on", onMode);
    els[i].setAttribute("aria-pressed", onMode ? "true" : "false");
  }
  els = document.querySelectorAll("[data-chain]");
  for(i=0;i<els.length;i++){
    var onChain = (els[i].getAttribute("data-chain")==="on") === aboneOpts.chain;
    els[i].classList.toggle("on", onChain);
    els[i].setAttribute("aria-pressed", onChain ? "true" : "false");
  }
  els = document.querySelectorAll("[data-ng-type]");
  for(i=0;i<els.length;i++){
    var onNg = els[i].getAttribute("data-ng-type")===ngType;
    els[i].classList.toggle("on", onNg);
    els[i].setAttribute("aria-pressed", onNg ? "true" : "false");
  }
  var list = document.getElementById("ngList");
  if(!ngRules.length){
    list.innerHTML = '<span class="ng-none">あぼーんはまだ登録されてないよ。</span>';
  } else {
    list.innerHTML = ngRules.map(function(r, idx){
      var label = ruleLabel(r);
      return '<span class="ng-chip"><span>' + esc(label) + '</span>'
        + '<button type="button" data-ng-remove="' + idx + '" aria-label="'
        + esc(label) + ' のあぼーんを解除">✕</button></span>';
    }).join("");
  }
  document.getElementById("ngClear").hidden = !ngRules.length;
}
/* Does this NG target exist in the snapshot posts/titles loaded so far?
   Returns the value to register (ID casing normalised) or null. */
function ngTargetValue(type, value){
  var needle = String(value || "").trim();
  if(!needle) return null;
  if(type === "thread"){
    return DATA.threads.some(function(t){ return String(t.id) === needle; })
      ? needle : null;
  }
  if(type === "title"){
    var tl = needle.toLowerCase();
    return DATA.threads.some(function(t){
      return t.title.toLowerCase().indexOf(tl) >= 0;
    }) ? needle : null;
  }
  var lower = needle.toLowerCase();
  for(var i=0;i<DATA.threads.length;i++){
    var posts = DATA.threads[i].posts || [];
    for(var j=0;j<posts.length;j++){
      var p = posts[j];
      if(type === "id" && String(p.pid).toLowerCase() === lower) return p.pid;
      if(type === "name" && String(p.name).toLowerCase().indexOf(lower) >= 0)
        return needle;
      if(type === "word" && String(p.body).toLowerCase().indexOf(lower) >= 0)
        return needle;
    }
  }
  return null;
}

function postMatchesWord(p, s){
  return p.name.toLowerCase().indexOf(s) >= 0
    || p.body.toLowerCase().indexOf(s) >= 0
    || ("id:"+p.pid).toLowerCase().indexOf(s) >= 0;
}
/* title search: thread name only */
function matchesTitle(t, q){
  return !q || t.title.toLowerCase().indexOf(q.toLowerCase()) >= 0;
}
/* word search: post body / name / ID inside the thread */
function matchesWord(t, q){
  if(!q) return true;
  var posts = t.posts || [];
  var cache = t._wordCache;
  if(cache && cache.q === q && cache.version === aboneVersion
      && cache.postsLength === posts.length) return cache.hit;
  var s = q.toLowerCase();
  var amap = aboneMap(t);
  var hit = false;
  for(var i=0;i<posts.length;i++){
    if(amap[posts[i].n]) continue;
    if(postMatchesWord(posts[i], s)){ hit = true; break; }
  }
  t._wordCache = { q:q, version:aboneVersion, postsLength:posts.length, hit:hit };
  return hit;
}
function snippet(t, q){
  if(!q) return "";
  var s = q.toLowerCase();
  var posts = t.posts || [];
  var amap = aboneMap(t);
  for(var i=0;i<posts.length;i++){
    var p = posts[i];
    if(amap[p.n]) continue;
    var idx = p.body.toLowerCase().indexOf(s);
    if(idx >= 0){
      var from = Math.max(0, idx-24), to = Math.min(p.body.length, idx+q.length+36);
      return ">>"+p.n+" "+p.name+"："+(from>0?"…":"")+p.body.slice(from,to).replace(/\n/g," ")+(to<p.body.length?"…":"");
    }
    if(p.name.toLowerCase().indexOf(s) >= 0) return ">>"+p.n+" 名前："+p.name;
    if(("id:"+p.pid).toLowerCase().indexOf(s) >= 0) return ">>"+p.n+" ID:"+p.pid;
  }
  return "";
}

function filtered(){
  var list = DATA.threads.filter(function(t){
    if(state.view==="fav" && !isFav(t.id)) return false;
    if(state.view==="history" && !viewCounts[t.id]) return false;
    if(state.board!=="all" && t.board!==state.board) return false;
    if(threadNgRule(t) && (aboneOpts.transparent || state.titleQ || state.wordQ)) return false;
    return matchesTitle(t, state.titleQ) && matchesWord(t, state.wordQ);
  });
  list.sort(function(a,b){
    if(state.view==="fav"){
      var fa = favOrder.indexOf(a.id), fb = favOrder.indexOf(b.id);
      if(fa < 0) fa = favOrder.length + a.id;
      if(fb < 0) fb = favOrder.length + b.id;
      return fa - fb;
    }
    if(state.view==="history"){
      var ls = (lastViewedSeq[b.id]||0) - (lastViewedSeq[a.id]||0);
      if(historySort === "recent"){
        if(ls) return ls;
      } else {
        var vc = (viewCounts[b.id]||0) - (viewCounts[a.id]||0);
        if(vc) return vc;
        if(ls) return ls;
      }
    }
    if(state.sort==="momentum"){
      var d = (b.momentum||0) - (a.momentum||0);
      if(d) return d;
    } else if(state.sort==="res"){
      var d2 = b.res - a.res;
      if(d2) return d2;
    }
    return a.updated < b.updated ? 1 : (a.updated > b.updated ? -1 : 0);
  });
  return list;
}

function bodyHtml(body, q, threadId){
  return String(body||"").split(/(>>\d+(?:[-,]\d+)*)/g).map(function(part){
    var m = part.match(/^>>(\d+(?:[-,]\d+)*)$/);
    if(m){
      return '<button type="button" class="anchor" data-anchor="'+m[1]+'" data-thread="'+threadId
        +'" aria-label="アンカー先 '+esc(part)+' を表示">'+esc(part)+'</button>';
    }
    return hi(part, q).replace(/\n/g, "<br>");
  }).join("");
}

function isJumpTarget(threadId, n){
  return !!(tvJumpPost && tvJumpPost.threadId===threadId && tvJumpPost.n===n);
}
function postHtml(p, q, threadId, reason, extraHtml){
  if(reason){
    if(aboneOpts.transparent) return "";
    return '<div class="post aboned" data-post-num="'+p.n+'"><div class="post-head">'
      + '<span class="post-num">'+p.n+'</span><span>あぼーん</span>'
      + '<span class="abone-reason">（'+reasonLabel(reason)+'）</span>'
      + '</div>'+(extraHtml||"")+'</div>';
  }
  var menuOpen = aboneMenu && aboneMenu.threadId===threadId && aboneMenu.n===p.n;
  var h = '<div class="post' + (isJumpTarget(threadId, p.n) ? ' jump-target' : '')
    + '" data-post-num="'+p.n+'"><div class="post-head">'
    + '<span class="post-num">'+p.n+'</span>名前：<span class="post-name">'+hi(p.name,q)+'</span> '
    + esc(shortDate(p.date))+' ID:'+esc(p.pid)
    + '<button type="button" class="abone-btn" data-abone-menu data-thread="'+threadId
    + '" data-num="'+p.n+'" aria-expanded="'+(!!menuOpen)+'">あぼーん</button>'
    + '</div>';
  if(menuOpen){
    h += '<div class="abone-menu"><span>このレスを</span>'
      + '<button type="button" class="abone-do" data-abone-add="id" data-thread="'+threadId
      + '" data-num="'+p.n+'">ID:'+esc(p.pid)+' であぼーん</button>'
      + '<button type="button" class="abone-do" data-abone-add="name" data-thread="'+threadId
      + '" data-num="'+p.n+'">名前「'+esc(p.name)+'」であぼーん</button>'
      + '<button type="button" data-abone-cancel>やめる</button></div>';
  }
  h += '<div class="post-body">'+bodyHtml(p.body, q, threadId)+'</div>'
    + (extraHtml||"") + '</div>';
  return h;
}

function highlightQ(){
  var q = String(tvSearchQ || "").trim();
  return (state.openId !== null && q) ? q : state.wordQ;
}

/* anchor popup: slides down from the top */
var anchorStack = [];
var lastAnchorBtn = null;

function parseAnchorNums(spec){
  var nums = [];
  String(spec).split(",").forEach(function(part){
    var m = part.match(/^(\d+)-(\d+)$/);
    if(m){
      var from = Number(m[1]), to = Number(m[2]);
      if(to < from){ var tmp = from; from = to; to = tmp; }
      for(var n = from; n <= to && nums.length < 50; n++) nums.push(n);
    } else if(/^\d+$/.test(part)){
      nums.push(Number(part));
    }
  });
  return nums;
}

function showAnchor(focusClose){
  var cur = anchorStack[anchorStack.length-1];
  if(!cur) return;
  var thread = null;
  for(var i=0;i<DATA.threads.length;i++){
    if(DATA.threads[i].id === cur.threadId){ thread = DATA.threads[i]; break; }
  }
  var byNum = {};
  ((thread && thread.posts) || []).forEach(function(p){ byNum[p.n] = p; });
  var amap = thread ? aboneMap(thread) : {};

  document.getElementById("anchorTitle").textContent =
    ">>" + cur.spec + (thread ? "　" + thread.title : "");
  document.getElementById("anchorBack").hidden = anchorStack.length < 2;

  var h = "", any = false;
  if(thread && threadNgRule(thread)){
    h = '<div class="anchor-missing">このスレはあぼーんされてるよ。</div>';
    any = true;
  } else parseAnchorNums(cur.spec).forEach(function(n){
    if(byNum[n]){
      var ph = postHtml(byNum[n], highlightQ(), cur.threadId, amap[n]);
      if(ph){ h += ph; any = true; }
    } else {
      if(thread && thread.full && fullState[thread.id] !== "done"
          && fullState[thread.id] !== "loading"
          && fullState[thread.id] !== "error"){
        loadFull(thread, { render:false }).then(function(){ refreshAnchor(); });
      }
      var why = (thread && thread.full && fullState[thread.id] === "loading")
        ? "中略を読み込み中だよ。終わるとここに出るよ。"
        : (thread && thread.full && fullState[thread.id] !== "done")
          ? "中略を読み込めなかったよ。スレ画面の中略からもう一度試してね。"
          : (thread && thread.posts
            ? "削除済みか、このスナップショットに入ってないよ。"
            : "このスレの本文はスナップショットに入ってないよ。");
      h += '<div class="anchor-missing">&gt;&gt;'+n+' はまだ表示できないよ。'+why+'</div>';
      any = true;
    }
  });
  if(!any) h += '<div class="anchor-missing">表示できるレスがないよ。</div>';
  if(thread && !threadNgRule(thread)){
    h += '<a class="open-orig" href="https://25ch.jp/thread/'+thread.id
      +'" target="_blank" rel="noopener">25chで全部読む ↗</a>';
  }
  var body = document.getElementById("anchorBody");
  body.innerHTML = h;
  body.scrollTop = 0;

  document.getElementById("anchorBackdrop").classList.add("open");
  document.body.classList.add("anchor-open");
  if(focusClose !== false) document.getElementById("anchorClose").focus();
}

function openAnchor(threadId, spec, btn, nested){
  if(!nested){
    anchorStack = [];
    lastAnchorBtn = btn;
  }
  anchorStack.push({ threadId: threadId, spec: spec });
  showAnchor();
}

function closeAnchor(){
  document.getElementById("anchorBackdrop").classList.remove("open");
  document.body.classList.remove("anchor-open");
  anchorStack = [];
  if(lastAnchorBtn && document.contains(lastAnchorBtn)) lastAnchorBtn.focus();
  lastAnchorBtn = null;
}

function findThread(id){
  for(var i=0;i<DATA.threads.length;i++)
    if(DATA.threads[i].id === id) return DATA.threads[i];
  return null;
}
var allFullCache = null;
function allThreadsFull(){
  if(allFullCache === null)
    allFullCache = DATA.threads.every(function(x){
      return x.full || (x.posts && x.posts.length >= x.res);
    });
  return allFullCache;
}
function availText(t, inThread){
  if(!t.posts) return '本文は本家でのみ読める';
  if(inThread){
    if(t.res===1) return '全レス読める（1レスのみ）';
    if(expandedFull[t.id] && (!t.full || fullState[t.id] === "done"))
      return t.posts.length < t.res
        ? '全レス表示中（削除済みを除く ' + t.posts.length + '件）'
        : '全レス表示中';
    if(t.full){
      if(expandedFull[t.id] && fullState[t.id] === "loading")
        return '全レスを読み込み中（中略表示）';
      if(expandedFull[t.id] && fullState[t.id] === "error")
        return '中略表示中（全レスを読み込めなかった）';
      return '全レス読める（中略表示）— 中略タップで全レス';
    }
    if(t.posts.length>=t.res) return '全レス表示中';
    return t.posts.length + 'レスのみ表示中（全 ' + t.res
      + 'レス・削除済みなどを除く）';
  }
  if(t.full) return '中略表示（タップで全レス）';
  if(t.posts.length>=t.res) return allThreadsFull() ? '' : '全レス読める';
  var snap = t._snapPosts || t.posts;
  if(snap.length===1)
    return snap[0].n===1 ? '&gt;&gt;1のみ' : '最新1レスのみ';
  return (snap[0].n===1
    ? '&gt;&gt;1＋最新' + (snap.length-1) + 'レスのみ'
    : '最新' + snap.length + 'レスのみ');
}
/* posts shown in the thread screen: snapshot subset until expanded.
   t.posts itself grows to the full set once the asset is loaded, so
   search / anchors / abone always see every loaded post. */
function displayPosts(t){
  if(!t.posts) return [];
  if(!t._snapPosts) return t.posts;
  if(expandedFull[t.id] && (!t.full || fullState[t.id] === "done"))
    return t.posts;
  return t._snapPosts;
}
function corpusTargets(){
  return DATA.threads.filter(function(t){
    return t.full && fullState[t.id] !== "done";
  });
}
function corpusFailedCount(){
  return DATA.threads.filter(function(t){
    return t.full && fullState[t.id] === "error";
  }).length;
}
function updateCorpusProgressUi(){
  if(searchLoading) updateSearchUi();
  if(aboneChecking)
    setAboneStatus("全レスを確認中… " + corpusProgress.done + "/"
      + corpusProgress.total + "スレ");
}
/* Load every omitted-post asset (concurrency-limited). Resolves with
   {done,total,failed}; individual failures are reported, not thrown. */
function ensureFullCorpus(){
  var targets = corpusTargets();
  if(!targets.length)
    return Promise.resolve({ done:0, total:0, failed:corpusFailedCount() });
  if(corpusLoadPromise) return corpusLoadPromise;
  corpusProgress = { done:0, total:targets.length };
  updateCorpusProgressUi();
  var idx = 0;
  function worker(){
    if(idx >= targets.length) return Promise.resolve();
    var t = targets[idx++];
    return loadFull(t, { render:false }).then(function(){
      corpusProgress.done++;
      updateCorpusProgressUi();
      return worker();
    });
  }
  var workers = [];
  for(var i=0;i<Math.min(8, targets.length);i++) workers.push(worker());
  corpusLoadPromise = Promise.all(workers).then(function(){
    corpusLoadPromise = null;
    var result = { done:corpusProgress.done, total:corpusProgress.total,
                   failed:corpusFailedCount() };
    /* land on the true first hit if a thread was opened mid-load */
    if(state.openId !== null && state.wordQ){
      var open = findThread(state.openId);
      if(open) prepareJumpToHit(open, state.wordQ);
    }
    render();
    refreshAnchor();
    return result;
  });
  return corpusLoadPromise;
}
function omitBarHtml(t){
  var dp = displayPosts(t);
  if(expandedFull[t.id] && t.full && fullState[t.id] === "loading"){
    var loadRange = dp.length > 1 && dp[1].n > 2
      ? '&gt;&gt;2〜&gt;&gt;' + (dp[1].n - 1) : '中略';
    return '<button type="button" class="omit" disabled>… ' + loadRange
      + 'を読み込み中 …</button>';
  }
  if(expandedFull[t.id] && (!t.full || fullState[t.id] === "done")){
    var shown = t.posts.length;
    var label = shown < t.res
      ? '全レス表示中（削除済みを除く '+shown+'件）— タップで中略に戻す'
      : '全 '+t.res+'レス表示中 — タップで中略に戻す';
    return '<button type="button" class="omit" data-collapse-full="'+t.id
      +'" data-focus-key="omit-'+t.id+'">… '+label+' …</button>';
  }
  if(dp.length < 2 || dp[1].n <= 2) return "";
  var range = '&gt;&gt;2〜&gt;&gt;'+(dp[1].n-1);
  if(fullState[t.id] === "loading"){
    return '<button type="button" class="omit" disabled>… 中略（'+range+'）を読み込み中 …</button>';
  }
  if(fullState[t.id] === "error"){
    return '<div class="omit omit-error">中略（'+range+'）を読み込めなかったよ。<br>'
      + '<button type="button" data-expand-full="'+t.id+'" data-focus-key="omit-'+t.id+'">もう一度試す</button>'
      + '<a href="https://25ch.jp/thread/'+t.id+'?view=all" target="_blank" rel="noopener">本家で全レス表示 ↗</a></div>';
  }
  if(t.full){
    return '<button type="button" class="omit" data-expand-full="'+t.id
      +'" data-focus-key="omit-'+t.id+'" aria-label="中略（'+range+'）をタップして全レスを表示">'
      + '… 中略（'+range+'／全 '+t.res+'レス）タップで全レス表示 …</button>';
  }
  return '<a class="omit" href="https://25ch.jp/thread/'+t.id+'?view=all" target="_blank" rel="noopener">'
    + '… 中略（'+range+'／全 '+t.res+'レス）タップで本家で全レス表示 …</a>';
}
/* load the omitted posts from this page's own bundled snapshot asset.
   Merges into t.posts (keeping the preview in t._snapPosts) without
   changing what is displayed; expansion is expandedFull's job. */
function loadFull(t, opts){
  opts = opts || {};
  if(!t.full) return Promise.resolve(true);
  if(fullState[t.id] === "done") return Promise.resolve(true);
  if(fullLoadPromises[t.id]) return fullLoadPromises[t.id];
  fullState[t.id] = "loading";
  if(opts.render !== false) render();
  var promise = fetch("assets/thread-" + t.id + ".json")
    .then(function(r){
      if(!r.ok) throw new Error("http " + r.status);
      return r.json();
    })
    .then(function(data){
      if(!data || data.id !== t.id || data.upto !== t.res || !Array.isArray(data.posts))
        throw new Error("snapshot mismatch");
      var byNum = {};
      t.posts.forEach(function(p){ byNum[p.n] = p; });
      data.posts.forEach(function(row){
        if(!byNum[row[0]])
          byNum[row[0]] = { n:row[0], name:row[1], date:row[2], pid:row[3], body:row[4] };
      });
      if(!t._snapPosts) t._snapPosts = t.posts;
      t.posts = Object.keys(byNum).map(function(k){ return byNum[k]; })
        .sort(function(a,b){ return a.n - b.n; });
      fullState[t.id] = "done";
      delete fullLoadPromises[t.id];
      if(opts.render !== false){ render(); refreshAnchor(); }
      return true;
    })
    .catch(function(){
      fullState[t.id] = "error";
      delete fullLoadPromises[t.id];
      if(opts.render !== false){ render(); refreshAnchor(); }
      return false;
    });
  fullLoadPromises[t.id] = promise;
  return promise;
}
/* expand to all posts (persisted in settings), optionally at a page:
   a number, or "last" for the final 50-post page */
function expandFull(t, targetPage){
  expandedFull[t.id] = true;
  suppressReadPos();
  if(typeof targetPage === "number") threadPage = targetPage;
  else if(targetPage === "last")
    threadPage = Math.max(0, Math.ceil(t.res / POST_PAGE_SIZE) - 1);
  tvScrollReset = true;
  render();
  loadFull(t).then(function(ok){
    if(ok && targetPage === "last"){
      var pages = Math.max(1, Math.ceil(t.posts.length / POST_PAGE_SIZE));
      threadPage = pages - 1;
      tvScrollReset = true;
      render();
    }
  });
}
/* parent = first anchor pointing at an earlier post that is present */
function parentNum(p, byNum){
  var re = />>(\d+)/g, m;
  while((m = re.exec(String(p.body||""))) !== null){
    var n = Number(m[1]);
    if(n !== p.n && n < p.n && byNum[n]) return n;
  }
  return null;
}
/* flatten posts into hierarchy order: [{p, depth, descendants, collapsed}] */
function treeItems(t, posts, amap){
  var byNum = {}, children = {}, roots = [];
  posts.forEach(function(p){ byNum[p.n] = p; children[p.n] = []; });
  posts.forEach(function(p){
    var par = parentNum(p, byNum);
    if(par === null) roots.push(p);
    else children[par].push(p);
  });
  var size = {};
  var order = [], stack = roots.slice();
  while(stack.length){
    var cur = stack.pop();
    order.push(cur);
    children[cur.n].forEach(function(c){ stack.push(c); });
  }
  for(var i=order.length-1;i>=0;i--){
    var p = order[i], s = 1;
    children[p.n].forEach(function(c){ s += size[c.n]; });
    size[p.n] = s;
  }
  var items = [];
  var walk = roots.slice().reverse().map(function(p){ return { p:p, depth:0 }; });
  while(walk.length){
    var it = walk.pop();
    var post = it.p;
    var hidden = amap[post.n] && aboneOpts.transparent;
    var collapsed = !!collapsedPosts[t.id+":"+post.n];
    if(!hidden){
      items.push({ p:post, depth:it.depth,
        descendants:size[post.n]-1, collapsed:collapsed });
    }
    if(hidden || !collapsed){
      var childDepth = hidden ? it.depth : it.depth + 1;
      var kids = children[post.n];
      for(var k=kids.length-1;k>=0;k--)
        walk.push({ p:kids[k], depth:childDepth });
    }
  }
  return items;
}
/* posts in this thread matching a word (body / name / ID), abone excluded */
function threadHits(t, term){
  if(!term) return displayPosts(t);
  var s = term.toLowerCase();
  var amap = aboneMap(t);
  /* t.posts is the full set once loaded, even in preview display */
  return (t.posts || []).filter(function(p){
    return !amap[p.n] && postMatchesWord(p, s);
  });
}
function visiblePosts(t){
  return displayPosts(t);
}
/* Opening a thread from word search: land on the first hit post (the same
   >>n the list snippet shows) instead of the top of the thread. */
function prepareJumpToHit(t, term){
  tvJumpPost = null;
  if(!t || !term || !t.posts) return;
  var hits = threadHits(t, term);
  if(!hits.length) return;
  jumpToPostNum(t, hits[0].n, true);
  tvHitIndex = 0;
}
/* hit count for the thread-screen bottom search bar */
function tvSearchCountText(t){
  var q = String(tvSearchQ || "").trim();
  if(!q) return "";
  var hits = threadHits(t, q);
  var s = (tvHitIndex >= 0 && hits.length)
    ? (tvHitIndex + 1) + "/" + hits.length + "件"
    : hits.length + "件";
  if(t.full && fullState[t.id] === "loading") s += "…";
  return s;
}
/* prev/next 50 posts pager for the thread screen. In preview display
   (>>1 + latest 10) it offers first/last 50 instead, so paging works
   without tapping the omit bar first. */
function threadPagerHtml(t){
  if(t.full && t.res > POST_PAGE_SIZE
      && (!expandedFull[t.id] || fullState[t.id] !== "done")){
    var total = fullState[t.id] === "done" ? t.posts.length : t.res;
    var pages = Math.max(1, Math.ceil(total / POST_PAGE_SIZE));
    var dp = displayPosts(t);
    var previewLabel = (dp.length && dp[0].n === 1)
      ? '&gt;&gt;1＋最新' + Math.max(0, dp.length - 1) + 'レスのみ表示中'
      : '中略表示中';
    return '<nav class="pager" aria-label="レスのページ送り">'
      + '<button type="button" class="nav prev" data-thread-preview-page="first"'
      + ' data-focus-key="tp-first">← 最初の' + POST_PAGE_SIZE + 'レス</button>'
      + '<div class="pos"><b>' + previewLabel + '</b><br>全 ' + total
      + 'レス・' + pages + 'ページ'
      + (fullState[t.id] === "loading" ? '（読み込み中）' : '') + '</div>'
      + '<button type="button" class="nav next" data-thread-preview-page="last"'
      + ' data-focus-key="tp-last">最後の' + POST_PAGE_SIZE + 'レス →</button>'
      + '</nav>';
  }
  var dpAll = visiblePosts(t);
  var pages2 = Math.max(1, Math.ceil(dpAll.length / POST_PAGE_SIZE));
  if(threadPage > pages2 - 1) threadPage = pages2 - 1;
  if(threadPage < 0) threadPage = 0;
  if(pages2 <= 1 || !dpAll.length) return "";
  var slice = dpAll.slice(threadPage * POST_PAGE_SIZE,
                          threadPage * POST_PAGE_SIZE + POST_PAGE_SIZE);
  var prevDis = threadPage <= 0 ? " disabled" : "";
  var nextDis = threadPage >= pages2 - 1 ? " disabled" : "";
  return '<nav class="pager" aria-label="レスのページ送り">'
    + '<button type="button" class="nav prev" data-thread-page="prev"'
    + ' data-focus-key="tp-prev"' + prevDis + '>← 前の' + POST_PAGE_SIZE + 'レス</button>'
    + '<div class="pos"><b>' + (threadPage + 1) + ' / ' + pages2 + 'ページ</b><br>'
    + '&gt;&gt;' + slice[0].n + '〜&gt;&gt;' + slice[slice.length - 1].n
    + '（全 ' + dpAll.length + 'レス）' + '</div>'
    + '<button type="button" class="nav next" data-thread-page="next"'
    + ' data-focus-key="tp-next"' + nextDis + '>次の' + POST_PAGE_SIZE + 'レス →</button>'
    + '</nav>';
}
function threadPostsHtml(t){
  if(!t.posts || !t.posts.length){
    return '<div class="omit">このスレの本文はスナップショットに入ってないよ</div>'
      + '<a class="open-orig" href="https://25ch.jp/thread/'+t.id+'?view=all" target="_blank" rel="noopener">25chで全部読む ↗</a>';
  }
  var amap = aboneMap(t);
  var dpAll = visiblePosts(t);
  var pages = Math.max(1, Math.ceil(dpAll.length / POST_PAGE_SIZE));
  if(threadPage > pages - 1) threadPage = pages - 1;
  if(threadPage < 0) threadPage = 0;
  var dp = dpAll.slice(threadPage * POST_PAGE_SIZE,
                       threadPage * POST_PAGE_SIZE + POST_PAGE_SIZE);
  var h = "";
  var q = highlightQ();
  if(threadMode === "flat"){
    h += postHtml(dp[0], q, t.id, amap[dp[0].n]) + unreadLineHtml(dp[0]);
    if(threadPage === 0) h += omitBarHtml(t);
    for(var i=1;i<dp.length;i++)
      h += postHtml(dp[i], q, t.id, amap[dp[i].n]) + unreadLineHtml(dp[i]);
    return h;
  }
  if(threadPage === 0) h += omitBarHtml(t);
  treeItems(t, dp, amap).forEach(function(it){
    var toggle = "";
    if(it.descendants > 0){
      toggle = '<button type="button" class="child-toggle" data-toggle-children="'
        + t.id + '" data-num="' + it.p.n + '" data-focus-key="kids-' + t.id + '-' + it.p.n
        + '" aria-expanded="' + (!it.collapsed) + '">'
        + (it.collapsed
            ? '▸ 返信' + it.descendants + '件を表示'
            : '▾ 返信' + it.descendants + '件')
        + '</button>';
    }
    h += '<div class="tree-post' + (it.depth ? " nested" : "")
      + '" style="margin-left:' + (Math.min(it.depth, 8) * 14) + 'px">'
      + postHtml(it.p, q, t.id, amap[it.p.n], toggle)
      + unreadLineHtml(it.p)
      + '</div>';
  });
  return h;
}
function renderThreadView(){
  var el = document.getElementById("threadView");
  var t = state.openId === null ? null : findThread(state.openId);
  if(t && threadNgRule(t)){ state.openId = null; t = null; }
  if(!t){
    el.classList.remove("open");
    el.hidden = true;
    document.body.classList.remove("thread-open");
    updateTvSeek();
    return;
  }
  var scroll = tvScrollReset ? 0 : el.scrollTop;
  tvScrollReset = false;
  var active = document.activeElement;
  var focusKey = active && el.contains(active)
    ? active.getAttribute("data-focus-key") : null;
  var selStart = null, selEnd = null;
  if(active && active.id === "tvSearchInput"){
    try{ selStart = active.selectionStart; selEnd = active.selectionEnd; }
    catch(e){ selStart = selEnd = null; }
  }
  var tvPosNum = Math.min(Math.max(1, tvCurrentNum || 1), Math.max(1, t.res));
  var h = '<div class="tv-bar">'
    + '<button type="button" class="tv-back" data-tv-back data-focus-key="tv-back">← 一覧へ</button>'
    + '<button type="button" class="tv-title" id="tvTitle" data-anchor="1" data-thread="' + t.id
    + '" data-focus-key="tv-title" title="タップで>>1のレスを表示"'
    + ' aria-label="' + esc(t.title) + '（タップで>>1のレスを表示）">'
    + '<span class="bbadge">' + esc(t.bname) + '</span>'
    + hi(t.title, state.titleQ) + '</button>'
    + '<span class="tv-pos" id="tvPos"><span class="tv-pos-cur" id="tvPosCur">&gt;&gt;'
    + tvPosNum + '</span> / 全 ' + t.res + 'レス</span></div>';
  h += '<div class="tv-meta">';
  if(t.momentum) h += '<span class="mom" title="勢い＝1日あたりのレス数（レス数÷スレが立ってからの日数、1時間未満は1時間として計算）">勢い' + t.momentum.toLocaleString() + '/日</span>';
  h += '<span>最終更新 ' + esc(shortDate(t.updated)) + relText(t.updated) + '</span>'
    + '<span>' + availText(t, true) + '</span>';
  if(viewCounts[t.id]) h += '<span class="viewed">閲覧 ' + viewCounts[t.id] + '回</span>';
  h += '</div>';
  h += '<div class="tv-controls" role="group" aria-label="レスの表示方法">'
    + '<span class="lbl">表示:</span>'
    + '<button type="button" class="seg-btn' + (threadMode==="tree" ? " on" : "")
    + '" data-thread-mode="tree" aria-pressed="' + (threadMode==="tree") + '" data-focus-key="mode-tree">階層（アンカー）</button>'
    + '<button type="button" class="seg-btn' + (threadMode==="flat" ? " on" : "")
    + '" data-thread-mode="flat" aria-pressed="' + (threadMode==="flat") + '" data-focus-key="mode-flat">番号順</button>'
    + favBtnHtml(t, true)
    + '<button type="button" class="seg-btn" data-thread-abone-ask="' + t.id
    + '" data-focus-key="thread-abone">このスレをあぼーん</button></div>';
  if(pendingThreadAbone === t.id){
    h += '<div class="ask-bar" role="group" aria-label="あぼーんの確認">'
      + '<span>このスレをあぼーんする？一覧から消えて、画面も閉じるよ。</span>'
      + '<button type="button" class="ask-do" data-thread-abone-do="' + t.id
      + '" data-focus-key="thread-abone">あぼーんする</button>'
      + '<button type="button" data-thread-abone-cancel data-focus-key="thread-abone-cancel">やめる</button>'
      + '</div>';
  }
  h += threadPagerHtml(t);
  h += '<div class="tv-posts">' + threadPostsHtml(t) + '</div>';
  h += threadPagerHtml(t);
  h += '<div class="tv-foot">'
    + '<a class="open-orig" href="https://25ch.jp/thread/' + t.id
    + '?view=all" target="_blank" rel="noopener">25chで全部読む ↗</a></div>';
  h += '<div class="tv-bottom"><div class="tv-bottom-inner">'
    + '<div class="tv-search-row"><span class="tv-search-ic" aria-hidden="true">🔎</span>'
    + '<input id="tvSearchInput" type="search" placeholder="スレ内検索（本文・名前・ID）"'
    + ' autocomplete="off" data-focus-key="tv-search" aria-label="スレ内検索"'
    + ' value="' + esc(tvSearchQ) + '">'
    + '<span class="tv-hit-count" id="tvHitCount" aria-live="polite">'
    + esc(tvSearchCountText(t)) + '</span>'
    + '<button type="button" class="tv-hit-btn" data-tv-hit="prev" aria-label="前のヒットへ">↑</button>'
    + '<button type="button" class="tv-hit-btn" data-tv-hit="next" aria-label="次のヒットへ">↓</button>'
    + '<button type="button" class="tv-hit-btn tv-hit-clear' + (tvSearchQ ? " show" : "")
    + '" data-tv-search-clear aria-label="スレ内検索をクリア">✕</button>'
    + '</div>'
    + '<div class="tv-back-row">'
    + '<button type="button" class="tv-back-main" data-tv-back data-focus-key="tv-back-bottom">スレ一覧にもどる</button>'
    + '<button type="button" class="tv-back-sub" data-tv-back-norecord>履歴に残さずにもどる</button>'
    + '</div></div></div>';
  document.getElementById("tvInner").innerHTML = h;
  el.hidden = false;
  el.classList.add("open");
  document.body.classList.add("thread-open");
  if(tvPendingScroll){
    var ps = tvPendingScroll;
    tvPendingScroll = null;
    if(ps.type === "bottom"){
      el.scrollTop = el.scrollHeight;
    } else {
      var target = el.querySelector('.tv-posts [data-post-num="' + ps.n + '"]');
      if(target){
        var bar0 = el.querySelector(".tv-bar");
        el.scrollTop += target.getBoundingClientRect().top
          - el.getBoundingClientRect().top - (bar0 ? bar0.offsetHeight : 0) - 4;
      } else {
        el.scrollTop = scroll;
      }
    }
  } else {
    el.scrollTop = scroll;
  }
  updateTvSeek();
  if(focusKey){
    var next = el.querySelector('[data-focus-key="' + focusKey + '"]');
    if(next){
      next.focus({ preventScroll:true });
      if(next.id === "tvSearchInput" && selStart !== null){
        try{ next.setSelectionRange(selStart, selEnd); }catch(e){}
      }
    }
  }
}/* 25ch viewer app, part 2 of 2 (see app-1.js header) */

function closeThreadView(keepHistory){
  if(keepHistory === false && openSnapshot
      && openSnapshot.id === state.openId){
    var id = openSnapshot.id;
    if(openSnapshot.count) viewCounts[id] = openSnapshot.count;
    else delete viewCounts[id];
    if(openSnapshot.seq) lastViewedSeq[id] = openSnapshot.seq;
    else delete lastViewedSeq[id];
    if(openSnapshot.read) readPos[id] = openSnapshot.read;
    else delete readPos[id];
  }
  state.openId = null;
  openSnapshot = null;
  pendingThreadAbone = null;
  aboneMenu = null;
  tvSearchQ = "";
  tvHitIndex = -1;
  tvJumpPost = null;
  tvUnreadAfter = null;
  tvPendingScroll = null;
  render();
  if(lastThreadBtn && document.contains(lastThreadBtn)) lastThreadBtn.focus();
  lastThreadBtn = null;
}

