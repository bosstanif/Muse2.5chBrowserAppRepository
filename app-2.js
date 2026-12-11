/* 25ch viewer app, part 2 of 2 */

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

function threadHtml(t, rank){
  var ng = threadNgRule(t);
  if(ng){
    return '<article class="thread aboned"><div class="meta thread-abone-row">'
      + '<span class="rank">'+rank+':</span><span>あぼーん</span>'
      + '<span class="abone-reason">（'+(ng.type==="thread" ? "スレ指定" : "スレタイ")+'）</span>'
      + '<button type="button" class="abone-btn" data-thread-unabone-type="'+ng.type
      + '" data-thread-unabone-value="'+esc(ng.value)+'">解除</button>'
      + '</div></article>';
  }
  var h = '<article class="thread" data-tid="' + t.id + '">';
  h += '<button type="button" class="thread-head" data-open="'+t.id+'">'
     + '<span class="rank">'+rank+':</span><span class="bbadge">'+esc(t.bname)+'</span>'
     + '<span class="ttitle">'+hi(t.title, state.titleQ)+'</span>'
     + '<span class="res">('+t.res+'レス)</span></button>';
  h += '<div class="meta"><span class="meta-info">';
  if(t.momentum) h += '<span class="mom" title="勢い＝1日あたりのレス数（レス数÷スレが立ってからの日数、1時間未満は1時間として計算）">勢い'+t.momentum.toLocaleString()+'/日</span>';
  h += '<span title="最終更新 '+esc(t.updated)+'">'
     + esc(updatedLabel(t)) + relText(t.updated) + '</span>';
  var av = availText(t);
  if(av) h += '<span class="avail-note'
    + (av === '中略表示（タップで全レス）'
        || av.indexOf('全レス読める') === 0 ? ' full' : ' partial')
    + '">' + av + '</span>';
  if(viewCounts[t.id]) h += '<span class="viewed">閲覧 '+viewCounts[t.id]+'回</span>';
  h += '</span><span class="thread-actions">';
  if(state.view === "fav")
    h += '<button type="button" class="drag-handle" data-drag-handle'
      + ' aria-label="ドラッグで並べ替え" title="ドラッグで並べ替え">⠿'
      + '<span class="drag-txt"> 並べ替え</span></button>';
  h += favBtnHtml(t, false);
  if(state.view === "history")
    h += '<button type="button" class="history-btn' + (isFav(t.id) ? " is-fav" : "")
      + '" data-history-remove="' + t.id
      + '" aria-label="スレ「' + esc(trunc(t.title, 30)) + '」を閲覧履歴から削除">削除</button>';
  h += '<button type="button" class="abone-btn" data-thread-abone="'+t.id
     + '" aria-label="スレ「'+esc(trunc(t.title, 30))+'」をあぼーん">'
     + '<span class="abone-prefix">スレ</span>あぼーん</button></span>';
  h += '</div>';
  var sn = snippet(t, state.wordQ);
  if(sn) h += '<div class="snippet">'+hi(sn, state.wordQ)+'</div>';
  h += '</article>';
  return h;
}

/* 「もっと読む」で継ぎ足し表示している件数。初期表示は LIST_INITIAL 件、
   継ぎ足しは PAGE_SIZE 件ずつ。検索・板・並び替え・あぼーん等の
   条件（シグネチャ）が変わったら LIST_INITIAL に戻す */
var listShown = LIST_INITIAL;
var listSig = null;

function pagerHtml(total, pages){
  var prevDis = state.page<=1 ? " disabled" : "";
  var nextDis = state.page>=pages ? " disabled" : "";
  var h = '<nav class="pager" aria-label="ページ送り">'
    + '<button type="button" class="nav prev" data-page="prev"'+prevDis+'>← 前の'+PAGE_SIZE+'件</button>'
    + '<div class="pos"><b>'+state.page+' / '+pages+'ページ</b><br>全 '+total+'件</div>'
    + '<button type="button" class="nav next" data-page="next"'+nextDis+'>次の'+PAGE_SIZE+'件 →</button>'
    + '</nav>';
  if(pages > 1){
    h += '<div class="pages">';
    for(var i=1;i<=pages;i++){
      h += '<button type="button" data-goto="'+i+'" aria-label="'+i+'ページ"'+(i===state.page?' class="on" aria-current="page"':'')+'>'+i+'</button>';
    }
    h += '</div>';
  }
  return h;
}

function setKeywordStatus(msg){
  var el = document.getElementById("keywordStatus");
  if(el) el.textContent = msg || "";
}
/* search fields hold a draft; state.titleQ / state.wordQ are the executed
   queries, and only the 検索 button (or Enter) copies draft -> executed */
function searchDrafts(){
  var t = document.getElementById("titleQ");
  var w = document.getElementById("wordQ");
  return { title: t ? t.value.trim() : "", word: w ? w.value.trim() : "" };
}
function updateSearchUi(){
  var d = searchDrafts();
  var pending = d.title !== state.titleQ || d.word !== state.wordQ;
  var ct = document.getElementById("clearTitleQ");
  if(ct) ct.classList.toggle("show", !!d.title);
  var cw = document.getElementById("clearWordQ");
  if(cw) cw.classList.toggle("show", !!d.word);
  var btn = document.getElementById("searchBtn");
  if(btn){
    btn.classList.toggle("pending", pending && !searchLoading);
    btn.textContent = searchLoading ? "検索中…" : "検索";
  }
  var st = document.getElementById("searchStatus");
  if(!st) return;
  if(searchLoading)
    st.textContent = "全レスを読み込み中… " + corpusProgress.done + "/"
      + corpusProgress.total + "スレ。中略も含めて探してるよ。";
  else if(pending)
    st.textContent = (state.titleQ || state.wordQ)
      ? "まだ実行してない変更があるよ。「検索」を押すまで、今の検索結果のままやよ。"
      : "まだ検索してないよ。「検索」を押すと実行するよ。";
  else if(state.titleQ && state.wordQ)
    st.textContent = "スレタイ「" + state.titleQ + "」とワード「" + state.wordQ + "」で検索中やよ。";
  else if(state.titleQ)
    st.textContent = "スレタイ「" + state.titleQ + "」で検索中やよ。";
  else if(state.wordQ)
    st.textContent = "ワード「" + state.wordQ + "」で検索中やよ（全レス対象）。";
  else
    st.textContent = "";
}
function executeSearch(navigate){
  var d = searchDrafts();
  var token = ++searchRunToken;
  if(navigate && screen !== "list"){
    screen = "list";
    state.view = "all";
  }
  state.titleQ = d.title;
  state.wordQ = d.word;
  document.getElementById("titleQ").value = d.title;
  document.getElementById("wordQ").value = d.word;
  /* the うちのMuse name is never cleared by a word search (lock or not) */
  setKeywordStatus("");
  searchLoading = !!(state.wordQ && corpusTargets().length);
  resetPage();
  if(navigate) window.scrollTo(0, 0);
  if(searchLoading){
    ensureFullCorpus().then(function(result){
      if(token !== searchRunToken) return;
      searchLoading = false;
      render();
      if(result.failed){
        var st = document.getElementById("searchStatus");
        if(st) st.textContent = "ワード「" + state.wordQ + "」で検索中やよ。"
          + result.failed + "スレは中略を読み込めなかったので、その分は表示中のレスだけが対象だよ。";
      }
    });
  }
}
function renderPresets(){
  var box = document.getElementById("presetChips");
  if(!box) return;
  if(!keywords.length){
    box.innerHTML = '<span class="preset-none">まだ無いよ。「＋ 追加」から増やせるよ。</span>';
    return;
  }
  var draft = searchDrafts();
  box.innerHTML = keywords.map(function(w, i){
    var on = draft.word === w && !draft.title;
    return '<span class="preset-wrap' + (on ? " on" : "") + '">'
      + '<button type="button" class="preset" data-keyword-search="' + i + '"'
      + ' aria-pressed="' + on + '" aria-label="キーワード「' + esc(w) + '」をスレ内ワード検索に入れる">'
      + esc(w) + '</button>'
      + '<button type="button" class="preset-tool" data-keyword-edit="' + i + '"'
      + ' aria-label="キーワード「' + esc(w) + '」を編集" title="編集">✎ 編集</button>'
      + '<button type="button" class="preset-tool" data-keyword-delete="' + i + '"'
      + ' aria-label="キーワード「' + esc(w) + '」を削除" title="削除">× 削除</button>'
      + '</span>';
  }).join("");
}
function openKeywordEditor(index){
  editingKeywordIndex = index;
  var edit = document.getElementById("keywordEdit");
  var input = document.getElementById("keywordInput");
  var save = document.getElementById("keywordSave");
  edit.hidden = false;
  document.getElementById("keywordAddToggle")
    .setAttribute("aria-expanded", "true");
  if(index >= 0){
    input.value = keywords[index];
    input.placeholder = "キーワードを変更";
    save.textContent = "変更を保存";
  } else {
    input.value = "";
    input.placeholder = "追加したいキーワードを入力";
    save.textContent = "追加する";
  }
  setKeywordStatus("");
  input.focus();
  input.select();
}
function closeKeywordEditor(){
  editingKeywordIndex = -1;
  document.getElementById("keywordEdit").hidden = true;
  document.getElementById("keywordInput").value = "";
  document.getElementById("keywordAddToggle")
    .setAttribute("aria-expanded", "false");
}
function saveKeyword(){
  var input = document.getElementById("keywordInput");
  var w = input.value.trim();
  if(!w){
    setKeywordStatus("キーワードを入力してね。");
    input.focus();
    return;
  }
  if(w.length > 50){
    setKeywordStatus("キーワードは50文字までだよ。");
    input.focus();
    return;
  }
  var dup = keywords.some(function(x, i){
    return i !== editingKeywordIndex && x.toLowerCase() === w.toLowerCase();
  });
  if(dup){
    setKeywordStatus("「" + w + "」はもうあるよ。");
    input.focus();
    input.select();
    return;
  }
  if(editingKeywordIndex >= 0){
    var old = keywords[editingKeywordIndex];
    keywords[editingKeywordIndex] = w;
    /* rename only updates the draft fields; the executed search is
       unchanged until 検索 is pressed */
    var wordEl = document.getElementById("wordQ");
    if(wordEl.value.trim() === old) wordEl.value = w;
    closeKeywordEditor();
    setKeywordStatus("キーワードを「" + old + "」から「" + w + "」に変えたよ。");
  } else {
    if(keywords.length >= 30){
      setKeywordStatus("キーワードは30個までだよ。");
      return;
    }
    keywords.push(w);
    closeKeywordEditor();
    setKeywordStatus("キーワード「" + w + "」を追加したよ。");
  }
  render();
}


/* ---- resume position / unread line ---- */
function suppressReadPos(){ readPosSuppressUntil = Date.now() + 150; }
function maxLoadedNum(t){
  return t.posts && t.posts.length ? t.posts[t.posts.length - 1].n : t.res;
}
function unreadLineHtml(p){
  return (tvUnreadAfter !== null && p.n === tvUnreadAfter)
    ? '<div class="unread-line"><span>▼ ここから未読</span></div>' : "";
}
/* position the thread screen at post `num`, expanding the omitted
   range when the post is not in the preview */
function jumpToPostNum(t, num, highlight){
  if(!t) return;
  tvCurrentNum = num;
  var preview = t._snapPosts || t.posts || [];
  var inPreview = preview.some(function(p){ return p.n === num; });
  if(inPreview && !expandedFull[t.id]){
    threadPage = 0;
  } else {
    expandedFull[t.id] = true;
    var dp = t.posts || [];
    if(!t.full || fullState[t.id] === "done"){
      var idx = -1;
      for(var i=0;i<dp.length;i++){ if(dp[i].n >= num){ idx = i; break; } }
      if(idx < 0) idx = Math.max(0, dp.length - 1);
      threadPage = Math.floor(idx / POST_PAGE_SIZE);
    } else {
      threadPage = Math.floor(Math.max(0, num - 1) / POST_PAGE_SIZE);
    }
  }
  /* unfold ancestors so tree mode doesn't hide the target post */
  var byNum = {};
  (t.posts || []).forEach(function(p){ byNum[p.n] = p; });
  var cur = byNum[num], guard = 0;
  while(cur && guard++ < 1000){
    var par = parentNum(cur, byNum);
    if(par === null) break;
    delete collapsedPosts[t.id + ":" + par];
    cur = byNum[par];
  }
  tvPendingScroll = { type:"post", n:num };
  if(highlight) tvJumpPost = { threadId:t.id, n:num, term:tvSearchQ };
  suppressReadPos();
}

/* ---- 🔥話題のスレ: momentum + length + recent activity ---- */
function parseJpDate(str){
  var m = String(str || "").match(
    /(\d{4})[\/-](\d{2})[\/-](\d{2})(?:\([^)]*\))?\s*(\d{2}):(\d{2})(?::(\d{2}))?/);
  if(!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
                  Number(m[4]), Number(m[5]), Number(m[6] || 0)) - 9 * 3600e3;
}
function hotThreads(){
  var asOf = parseJpDate(DATA.as_of) || Date.now();
  return DATA.threads
    .filter(function(t){ return !threadNgRule(t); })
    .map(function(t){
      var ageH = Math.max(0, (asOf - parseJpDate(t.updated)) / 3600e3);
      var score = 2 * Math.log1p(t.momentum || 0)
        + 1.2 * Math.log1p(t.res || 0)
        + 2.5 * Math.exp(-ageH / 48);
      return { t:t, score:score };
    })
    .sort(function(a, b){ return b.score - a.score; })
    .slice(0, 5)
    .map(function(x){ return x.t; });
}
function renderHot(){
  var panel = document.getElementById("hotPanel");
  if(!panel) return;
  var show = screen === "list" && state.view === "all"
    && !state.titleQ && !state.wordQ;
  panel.hidden = !show;
  if(!show){ panel.innerHTML = ""; return; }
  var h = '<div class="hot-head"><span class="hot-title">🔥 話題のスレ'
    + (state.board !== "all" ? '（全板から）' : '') + '</span>'
    + '<span class="hot-note">番号は勢い・レス数・新しさの合成順（下と重複あり）</span>'
    + '<button type="button" class="hot-toggle" data-hot-toggle'
    + ' aria-expanded="' + (!hotHidden) + '"'
    + ' aria-label="' + (hotHidden ? "話題のスレを表示" : "話題のスレを隠す") + '">'
    + (hotHidden ? "表示" : "隠す") + '</button></div>';
  if(!hotHidden)
    h += hotThreads().map(function(t, i){
      return threadHtml(t, "🔥" + (i + 1));
    }).join("");
  panel.innerHTML = h;
}

/* ---- bottom menu chrome ---- */
function renderChrome(){
  var list = document.getElementById("screenList");
  var search = document.getElementById("screenSearch");
  var settings = document.getElementById("screenSettings");
  if(list) list.hidden = screen !== "list";
  if(search) search.hidden = screen !== "search";
  if(settings) settings.hidden = screen !== "settings";
  var active = screen === "list"
    ? (state.view === "fav" ? "fav" : "list") : screen;
  document.querySelectorAll("[data-nav]").forEach(function(b){
    var on = b.getAttribute("data-nav") === active;
    b.classList.toggle("on", on);
    if(on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  var badge = document.getElementById("navFavCnt");
  if(badge) badge.textContent = favCount() ? String(favCount()) : "";
  var ht = document.getElementById("historyTools");
  if(ht) ht.hidden = state.view !== "history";
  var ft = document.getElementById("favTools");
  if(ft) ft.hidden = state.view !== "fav";
  var sorts = document.getElementById("sorts");
  if(sorts) sorts.style.display = state.view === "fav" ? "none" : "";
  document.querySelectorAll("[data-history-sort]").forEach(function(b){
    var on = b.getAttribute("data-history-sort") === historySort;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function setScreen(name){
  screenScroll[screen] = window.scrollY;
  screen = name;
  render();
  window.scrollTo(0, screenScroll[name] || 0);
  updateListSeek();
}
function renderRecentBack(){
  var box = document.getElementById("recentBack");
  if(!box) return;
  var bestId = null, bestSeq = -1;
  Object.keys(lastViewedSeq).forEach(function(id){
    if(lastViewedSeq[id] > bestSeq){
      bestSeq = lastViewedSeq[id];
      bestId = Number(id);
    }
  });
  var t = bestId === null ? null : findThread(bestId);
  if(!t || threadNgRule(t)){ box.innerHTML = ""; return; }
  box.innerHTML = '<button type="button" class="recent-back" data-open="'
    + t.id + '">↩ 直近の閲覧スレに戻る'
    + '<span class="rb-title">' + esc(trunc(t.title, 40))
    + ' (' + t.res + 'レス)</span></button>';
}

/* ---- vertical seekbars ---- */
function clamp01(v){ return Math.min(1, Math.max(0, v)); }
function setSeek(root, frac, topLabel, bottomLabel, redFrac){
  if(!root) return;
  var track = root.querySelector("[data-seek-track]");
  if(track){
    track.setAttribute("aria-valuenow",
      String(Math.round(clamp01(frac) * 100)));
    track.setAttribute("aria-valuetext", topLabel + "〜" + bottomLabel);
  }
  var thumb = root.querySelector("[data-seek-thumb]");
  if(thumb) thumb.style.top = (clamp01(frac) * 100) + "%";
  var lt = root.querySelector("[data-seek-label-top]");
  if(lt) lt.textContent = topLabel;
  var lb = root.querySelector("[data-seek-label-bottom]");
  if(lb) lb.textContent = bottomLabel;
  var red = root.querySelector("[data-seek-red]");
  if(red){
    red.hidden = redFrac === null;
    if(redFrac !== null) red.style.top = (clamp01(redFrac) * 100) + "%";
  }
}
var listSeekDragging = false;
function updateListSeek(){
  var root = document.getElementById("listSeek");
  if(!root) return;
  var max = document.documentElement.scrollHeight - window.innerHeight;
  var show = screen === "list" && state.openId === null && max > 4;
  root.hidden = !show;
  if(show){
    if(!listSeekDragging){
      /* sit below the banner (clear of the 本家 link) while it is on
         screen, then rise to the top edge as it scrolls away */
      var banner = document.querySelector(".banner");
      var top = banner
        ? Math.max(12, banner.getBoundingClientRect().bottom + 8) : 64;
      /* on phones also clear the hot-threads heading row, so the
         top button never sits on the panel title / hide toggle */
      if(window.innerWidth <= 640){
        var hotHead = document.querySelector(
          "#hotPanel:not([hidden]) .hot-head");
        if(hotHead)
          top = Math.max(top, hotHead.getBoundingClientRect().bottom + 8);
      }
      top = Math.min(top, Math.max(12, window.innerHeight * 0.45));
      root.style.top = top + "px";
    }
    setSeek(root, window.scrollY / max, "1スレ目", lastListTotal + "スレ", null);
  }
}
function updateTvSeek(){
  var root = document.getElementById("tvSeek");
  var t = state.openId === null ? null : findThread(state.openId);
  if(!root) return;
  root.hidden = !t;
  if(!t) return;
  /* keep the seekbar below the sticky title bar, however tall the
     full title makes it, so it never covers the position readout */
  var tvBar = document.querySelector(".tv-bar");
  if(tvBar) root.style.top = (tvBar.offsetHeight + 8) + "px";
  var posCur = document.getElementById("tvPosCur");
  if(posCur) posCur.textContent = ">>"
    + Math.min(Math.max(1, tvCurrentNum || 1), Math.max(1, t.res));
  var frac = (tvCurrentNum - 1) / Math.max(1, t.res - 1);
  var red = tvUnreadAfter !== null ? tvUnreadAfter / Math.max(1, t.res) : null;
  setSeek(root, frac, "1レス目", t.res + "レス", red);
}
function wireSeekbar(rootId, cb){
  var root = document.getElementById(rootId);
  if(!root) return;
  var track = root.querySelector("[data-seek-track]");
  var dragging = false;
  function fracFromEvent(ev){
    var r = track.getBoundingClientRect();
    return clamp01((ev.clientY - r.top) / Math.max(1, r.height));
  }
  track.addEventListener("pointerdown", function(ev){
    dragging = true;
    if(cb.onDrag) cb.onDrag(true);
    try{ track.setPointerCapture(ev.pointerId); }catch(e){}
    ev.preventDefault();
    cb.onSeek(fracFromEvent(ev));
  });
  track.addEventListener("pointermove", function(ev){
    if(dragging) cb.onSeek(fracFromEvent(ev));
  });
  function end(ev){
    if(!dragging) return;
    dragging = false;
    cb.onSeek(fracFromEvent(ev));
    if(cb.onDrag) cb.onDrag(false);
  }
  track.addEventListener("keydown", function(ev){
    var cur = (Number(track.getAttribute("aria-valuenow")) || 0) / 100;
    var step = null;
    if(ev.key === "ArrowDown" || ev.key === "ArrowRight") step = 0.05;
    else if(ev.key === "ArrowUp" || ev.key === "ArrowLeft") step = -0.05;
    else if(ev.key === "PageDown") step = 0.25;
    else if(ev.key === "PageUp") step = -0.25;
    else if(ev.key === "Home"){ ev.preventDefault(); cb.onTop(); return; }
    else if(ev.key === "End"){ ev.preventDefault(); cb.onBottom(); return; }
    if(step === null) return;
    ev.preventDefault();
    cb.onSeek(clamp01(cur + step));
  });
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", function(){ dragging = false; if(cb.onDrag) cb.onDrag(false); });
  root.querySelector("[data-seek-top]")
    .addEventListener("click", cb.onTop);
  root.querySelector("[data-seek-bottom]")
    .addEventListener("click", cb.onBottom);
}

function renderSearchChips(){
  var box = document.getElementById("searchChips");
  if(!box) return;
  var chips = [];
  if(state.titleQ)
    chips.push('<span class="search-chip"><span class="q">スレタイ「'
      + esc(state.titleQ) + '」</span>'
      + '<button type="button" data-clear-search="title"'
      + ' aria-label="スレタイ検索「' + esc(state.titleQ) + '」を解除">✕</button></span>');
  if(state.wordQ)
    chips.push('<span class="search-chip"><span class="q">ワード「'
      + esc(state.wordQ) + '」</span>'
      + '<button type="button" data-clear-search="word"'
      + ' aria-label="ワード検索「' + esc(state.wordQ) + '」を解除">✕</button></span>');
  box.hidden = !chips.length;
  box.innerHTML = chips.length
    ? '<span class="lbl">🔎 検索中:</span>' + chips.join("") : "";
}
function render(){
  var list = filtered();
  lastListTotal = list.length;
  var sig = [state.titleQ, state.wordQ, state.board, state.sort,
    state.view, state.page, list.length,
    list.length ? list[0].id : "", list.length ? list[list.length-1].id : ""
  ].join("|");
  if(listSig !== null && sig !== listSig) listShown = LIST_INITIAL;
  listSig = sig;
  var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if(state.page > pages) state.page = pages;
  var from = (state.page-1)*PAGE_SIZE;
  var slice = list.slice(from, from+listShown);
  renderChrome();
  renderSearchChips();
  renderHot();
  renderRecentBack();

  document.getElementById("pagerTop").innerHTML =
    list.length ? pagerHtml(list.length, pages) : "";
  document.getElementById("pagerBottom").innerHTML =
    list.length ? pagerHtml(list.length, pages) : "";

  var lm = document.getElementById("loadMore");
  if(lm){
    var shownTo = from + slice.length;
    var remain = list.length - shownTo;
    if(slice.length && remain > 0){
      lm.innerHTML = '<button type="button" class="load-more-btn" data-load-more>'
        + 'もっと読む（次の' + Math.min(PAGE_SIZE, remain) + '件）'
        + '<span class="load-more-sub">' + shownTo + ' / 全' + list.length
        + '件表示中・残り' + remain + '件</span></button>';
    } else if(slice.length && list.length > LIST_INITIAL){
      lm.innerHTML = '<div class="load-more-end">ここまでだよ（全'
        + list.length + '件）</div>';
    } else {
      lm.innerHTML = "";
    }
  }

  var el = document.getElementById("list");
  if(!slice.length){
    var emptyMsg;
    var boardName = "";
    BOARDS.forEach(function(pair){
      if(pair[0] === state.board) boardName = pair[1];
    });
    var searching = !!(state.titleQ || state.wordQ);
    if(state.view==="fav" && !favCount())
      emptyMsg = 'お気に入りはまだ無いよ。<br>スレ一覧で☆ボタンを押すと、ここに集まるよ。';
    else if(state.view==="history" && !historyCount())
      emptyMsg = 'まだ開いたスレが無いよ。<br>スレを開くと「閲覧履歴」に残るよ。';
    else if((state.view==="fav" || state.view==="history")
        && state.board !== "all" && !searching)
      emptyMsg = (state.view==="fav" ? 'お気に入り' : '閲覧履歴')
        + 'はあるけど、「' + esc(boardName) + '」板には無いよ。<br>'
        + '板を「全板」に戻すと見えるよ。';
    else if((state.view==="fav" || state.view==="history")
        && state.board !== "all" && searching)
      emptyMsg = (state.view==="fav" ? 'お気に入り' : '閲覧履歴')
        + 'の中に、「' + esc(boardName) + '」板と検索の条件に合うスレが無かったよ。<br>'
        + '板を「全板」に戻すか、上の✕で検索を解除してみてね。';
    else if((state.view==="fav" || state.view==="history") && searching)
      emptyMsg = (state.view==="fav" ? 'お気に入り' : '閲覧履歴')
        + 'の中に、検索に合うスレが無かったよ。<br>'
        + '上の✕で検索を解除してみてね。';
    else
      emptyMsg = '該当するスレが無かったよ。<br>スレタイ検索／スレ内ワード検索や板を変えてみてね。';
    el.innerHTML = '<div class="empty">' + emptyMsg + '</div>';
  } else {
    el.innerHTML = slice.map(function(t,i){ return threadHtml(t, from+i+1); }).join("");
  }

  var chips = document.querySelectorAll(".board-chip");
  for(var i=0;i<chips.length;i++){
    var onBoard = chips[i].getAttribute("data-board")===state.board;
    chips[i].classList.toggle("on", onBoard);
    chips[i].setAttribute("aria-pressed", onBoard ? "true" : "false");
  }
  var sorts = document.querySelectorAll(".sort-btn");
  for(var j=0;j<sorts.length;j++){
    var onSort = sorts[j].getAttribute("data-sort")===state.sort;
    sorts[j].classList.toggle("on", onSort);
    sorts[j].setAttribute("aria-pressed", onSort ? "true" : "false");
  }
  updateSearchUi();
  var tabs = document.querySelectorAll(".view-tab");
  for(var k=0;k<tabs.length;k++){
    var onTab = tabs[k].getAttribute("data-view")===state.view;
    tabs[k].classList.toggle("on", onTab);
    tabs[k].setAttribute("aria-pressed", onTab ? "true" : "false");
  }
  document.getElementById("cntAll").textContent = DATA.threads.length;
  document.getElementById("cntHistory").textContent = historyCount();
  document.getElementById("cntFav").textContent = favCount();
  renderPresets();
  renderAbonePanel();
  renderSettingsSummary();
  syncSettingsSoon();
  renderThreadView();
  updateListSeek();
}

function resetPage(){ state.page = 1; listShown = LIST_INITIAL; state.openId = null; aboneMenu = null; render(); }
function goPage(p){
  var pages = Math.max(1, Math.ceil(filtered().length / PAGE_SIZE));
  state.page = Math.min(pages, Math.max(1, p));
  listShown = LIST_INITIAL;
  state.openId = null;
  aboneMenu = null;
  render();
  document.getElementById("pagerTop").scrollIntoView({block:"start"});
}

/* controls */
(function init(){
  if(!loadSettingsFromHash()) loadSettingsFromStorage();
  initSettingsPanel();
  renderMuseLock();
  if(hasPostNgRules() || aboneOpts.chain) ensureFullCorpus();
  function renderSnapTime(){
    var el = document.getElementById("snapTime");
    if(!el) return;
    var asOf = parseJpDate(DATA.as_of);
    var ageMin = asOf ? Math.max(0, Math.floor((Date.now() - asOf) / 60000)) : 0;
    var age = ageMin < 1 ? "たった今"
      : ageMin < 60 ? "約" + ageMin + "分前"
      : ageMin < 1440 ? "約" + Math.floor(ageMin / 60) + "時間前"
      : "約" + Math.floor(ageMin / 1440) + "日前";
    var stale = ageMin >= 120;
    el.textContent = DATA.as_of + " 取得（" + (stale ? "⚠ " : "") + age + "）";
    el.classList.toggle("snap-stale", stale);
    if(stale) el.title = "取得から2時間以上たってるよ。最新のレスは本家で確認してね。";
    else el.removeAttribute("title");
  }
  renderSnapTime();
  setInterval(renderSnapTime, 60000);
  var fullPosts = DATA.threads.filter(function(t){
    return t.full || (t.posts && t.posts.length >= t.res);
  }).length;
  var partialPosts = DATA.threads.length - fullPosts;
  document.getElementById("note").innerHTML =
    '<details class="note-details"><summary>使い方・このビューアについて</summary>'
    + '<ul class="hint-list">'
    + (partialPosts > 0
        ? '<li>スナップショットの ' + DATA.threads.length
          + ' スレ全部に本文が入っていて、そのうち ' + fullPosts
          + ' スレは中略分も含めて全レス表示でき、残り ' + partialPosts
          + ' スレは削除済みなどを除く表示できるレスだけ入ってるよ。</li>'
        : '<li>スナップショットの ' + DATA.threads.length
          + ' スレは中略分も含めて全レス読めるよ（一覧では中略のあるスレに「中略表示（タップで全レス）」と出すよ）。</li>')
    + '<li>「勢い」は1日あたりのレス数（レス数÷スレが立ってからの日数、立って1時間未満のスレは1時間として計算）だよ。</li>'
    + '<li>スレタイをタップで開くと、初めてのスレは最新レス、2回目からは前回見ていた続き（▼ここから未読）から開くよ。中略タップや50レス送りで全レスが読めるよ。</li>'
    + '<li>&gt;&gt;番号をタップすると、アンカー先が上から表示されるよ。</li>'
    + '<li>あぼーん・お気に入り・閲覧履歴・キーワードは自分だけに効くよ。検索は下の🔎、あぼーんと設定の保存は⚙️からどうぞ。設定はURLの末尾に残って、ファイルにも書き出せるよ。</li>'
    + '</ul></details>';
  document.getElementById("foot").innerHTML =
    "データは取得時点のスナップショット（写し）で、約1時間ごとに取り直して更新してるよ。"
    + "このビューアはROM専（読むだけ・書き込みなし）だよ。最新のレスは本家で確認してね。";

  document.querySelectorAll(".view-tab").forEach(function(b){
    b.addEventListener("click", function(){
      state.view = b.getAttribute("data-view");
      screen = "list";
      resetPage();
    });
  });

  document.getElementById("presetChips").addEventListener("click", function(ev){
    var t = ev.target;
    var searchBtn = t.closest ? t.closest("[data-keyword-search]") : null;
    var editBtn = t.closest ? t.closest("[data-keyword-edit]") : null;
    var delBtn = t.closest ? t.closest("[data-keyword-delete]") : null;
    if(searchBtn){
      var w = keywords[Number(searchBtn.getAttribute("data-keyword-search"))];
      if(w == null) return;
      /* word search only (title cleared) so the AND trap can't happen;
         search itself runs when 検索 is pressed */
      document.getElementById("wordQ").value = w;
      document.getElementById("titleQ").value = "";
      updateSearchUi();
      renderPresets();
      setKeywordStatus("キーワード「" + w + "」をスレ内ワード検索に入れたよ。「検索」を押すと実行してスレ一覧に移るよ。");
    } else if(editBtn){
      openKeywordEditor(Number(editBtn.getAttribute("data-keyword-edit")));
    } else if(delBtn){
      var idx = Number(delBtn.getAttribute("data-keyword-delete"));
      var removed = keywords[idx];
      if(removed == null) return;
      keywords.splice(idx, 1);
      if(editingKeywordIndex === idx) closeKeywordEditor();
      else if(editingKeywordIndex > idx) editingKeywordIndex--;
      setKeywordStatus("キーワード「" + removed + "」を削除したよ。");
      render();
      showToast("キーワード「" + removed + "」を削除したよ。", function(){
        if(keywords.indexOf(removed) < 0)
          keywords.splice(Math.min(idx, keywords.length), 0, removed);
        setKeywordStatus("キーワード「" + removed + "」を戻したよ。");
        render();
      }, "keyword");
    }
  });
  document.getElementById("keywordAddToggle").addEventListener("click", function(){
    if(document.getElementById("keywordEdit").hidden) openKeywordEditor(-1);
    else closeKeywordEditor();
  });
  document.getElementById("keywordSave").addEventListener("click", saveKeyword);
  document.getElementById("keywordCancel").addEventListener("click", function(){
    closeKeywordEditor();
    setKeywordStatus("");
  });
  document.getElementById("keywordReset").addEventListener("click", function(){
    var prevKeywords = keywords.slice();
    keywords = DEFAULT_KEYWORDS.slice();
    closeKeywordEditor();
    setKeywordStatus("キーワードを初期の3つ（" + DEFAULT_KEYWORDS.join("・") + "）に戻したよ。");
    render();
    showToast("キーワードを初期の3つに戻したよ。", function(){
      keywords = prevKeywords;
      setKeywordStatus("キーワードを戻す前に戻したよ。");
      render();
    }, "keyword");
  });
  document.getElementById("keywordInput").addEventListener("keydown", function(ev){
    if(ev.key === "Enter"){ ev.preventDefault(); saveKeyword(); }
    else if(ev.key === "Escape"){ closeKeywordEditor(); setKeywordStatus(""); }
  });

  var boards = document.getElementById("boards");
  BOARDS.forEach(function(pair){
    var cnt = pair[0]==="all" ? DATA.threads.length
      : DATA.threads.filter(function(t){ return t.board===pair[0]; }).length;
    var b = document.createElement("button");
    b.type = "button"; b.className = "board-chip"; b.setAttribute("data-board", pair[0]);
    b.setAttribute("aria-pressed", pair[0]===state.board ? "true" : "false");
    /* 全板の件数は「全スレ」タブ側と重なるので出さない */
    b.innerHTML = esc(pair[1])
      + (pair[0]==="all" ? "" : ' <span class="cnt">'+cnt+'</span>');
    b.addEventListener("click", function(){ state.board = pair[0]; resetPage(); });
    boards.appendChild(b);
  });

  var sorts = document.getElementById("sorts");
  SORTS.forEach(function(pair){
    var b = document.createElement("button");
    b.type = "button"; b.className = "sort-btn"; b.setAttribute("data-sort", pair[0]);
    b.setAttribute("aria-pressed", pair[0]===state.sort ? "true" : "false");
    b.textContent = pair[1];
    b.addEventListener("click", function(){ state.sort = pair[0]; resetPage(); });
    sorts.appendChild(b);
  });

  var titleQ = document.getElementById("titleQ");
  var wordQ = document.getElementById("wordQ");
  var museName = document.getElementById("museName");
  function applyName(){
    wordQ.value = museName.value.trim();
    titleQ.value = "";
    executeSearch(true);
  }
  document.getElementById("museLock").addEventListener("click", function(){
    museLocked = !museLocked;
    renderMuseLock();
    syncSettingsSoon();
    if(!museLocked) museName.focus();
  });
  /* typing only edits the draft; the search itself runs from the
     検索 button / Enter (and 名前で探す for the name row) */
  museName.addEventListener("input", function(){ syncSettingsSoon(); });
  museName.addEventListener("keydown", function(ev){
    if(ev.key === "Enter" && !ev.isComposing){
      ev.preventDefault(); applyName(); museName.blur();
    }
  });
  document.getElementById("nameSearch").addEventListener("click", function(){
    if(!museName.value.trim()){
      if(museLocked){
        document.getElementById("museStatus").textContent =
          "ロック中やけど名前が空だよ。ロックを外して名前を入れてね。";
      } else museName.focus();
      return;
    }
    applyName();
  });
  function onSearchDraftInput(){
    setKeywordStatus("");
    updateSearchUi();
    renderPresets();
  }
  titleQ.addEventListener("input", onSearchDraftInput);
  wordQ.addEventListener("input", onSearchDraftInput);
  [titleQ, wordQ].forEach(function(el){
    el.addEventListener("keydown", function(ev){
      if(ev.key === "Enter" && !ev.isComposing){
        ev.preventDefault(); executeSearch(true); el.blur();
      }
    });
  });
  document.getElementById("searchBtn").addEventListener("click", function(){
    executeSearch(true);
  });
  /* clear re-runs the search immediately with that field emptied */
  document.getElementById("clearTitleQ").addEventListener("click", function(){
    titleQ.value = ""; executeSearch(false); titleQ.focus();
  });
  document.getElementById("clearWordQ").addEventListener("click", function(){
    wordQ.value = ""; executeSearch(false); wordQ.focus();
  });
  /* ✕ on the list-screen search chip clears just that executed query */
  document.getElementById("searchChips").addEventListener("click", function(ev){
    var btn = ev.target.closest ? ev.target.closest("[data-clear-search]") : null;
    if(!btn) return;
    if(btn.getAttribute("data-clear-search") === "title"){
      state.titleQ = ""; titleQ.value = "";
    } else {
      state.wordQ = ""; wordQ.value = "";
      searchRunToken++;
      searchLoading = false;
    }
    resetPage();
  });

  /* in-thread search (thread screen bottom bar): typing highlights
     hits live and shows the count; ↑/↓ (or Enter) cycles through them */
  var threadViewEl = document.getElementById("threadView");
  var tvSearchTimer = null;
  function jumpHit(dir){
    var t = state.openId === null ? null : findThread(state.openId);
    var q = String(tvSearchQ || "").trim();
    if(!t || !q) return;
    var hits = threadHits(t, q);
    if(!hits.length) return;
    tvHitIndex = tvHitIndex < 0
      ? (dir > 0 ? 0 : hits.length - 1)
      : (tvHitIndex + dir + hits.length) % hits.length;
    jumpToPostNum(t, hits[tvHitIndex].n, true);
    render();
  }
  threadViewEl.addEventListener("input", function(ev){
    if(ev.target.id !== "tvSearchInput") return;
    tvSearchQ = ev.target.value;
    tvHitIndex = -1;
    tvJumpPost = null;
    var t = state.openId === null ? null : findThread(state.openId);
    if(t && tvSearchQ.trim() && t.full && fullState[t.id] !== "done")
      loadFull(t).then(function(){
        if(state.openId === t.id){ tvHitIndex = -1; render(); }
      });
    if(tvSearchTimer) clearTimeout(tvSearchTimer);
    tvSearchTimer = setTimeout(function(){ render(); }, 160);
  });
  threadViewEl.addEventListener("keydown", function(ev){
    if(ev.target.id === "tvSearchInput" && ev.key === "Enter"
        && !ev.isComposing){
      ev.preventDefault();
      tvSearchQ = ev.target.value;
      jumpHit(1);
    }
  });
  threadViewEl.addEventListener("click", function(ev){
    var t = ev.target;
    var hitBtn = t.closest ? t.closest("[data-tv-hit]") : null;
    if(hitBtn){
      jumpHit(hitBtn.getAttribute("data-tv-hit") === "next" ? 1 : -1);
      return;
    }
    if(t.closest && t.closest("[data-tv-search-clear]")){
      tvSearchQ = ""; tvHitIndex = -1; tvJumpPost = null;
      render();
      var input = document.getElementById("tvSearchInput");
      if(input) input.focus();
    }
  });

  /* abone controls */
  document.querySelectorAll("[data-abone-mode]").forEach(function(b){
    b.addEventListener("click", function(){
      aboneOpts.transparent = b.getAttribute("data-abone-mode")==="transparent";
      setAboneStatus(aboneOpts.transparent
        ? "透明あぼーんにしたよ。あぼーん済みレスは跡形なく消える。"
        : "あぼーんと表示するようにしたよ。");
      render(); refreshAnchor();
    });
  });
  document.querySelectorAll("[data-chain]").forEach(function(b){
    b.addEventListener("click", function(){
      aboneOpts.chain = b.getAttribute("data-chain")==="on";
      aboneVersion++;
      setAboneStatus(aboneOpts.chain
        ? "連鎖あぼーんにしたよ。返信レスも一緒に消える。"
        : "連鎖を切ったよ。");
      render(); refreshAnchor();
      if(aboneOpts.chain) ensureFullCorpus();
    });
  });
  var ngInput = document.getElementById("ngInput");
  document.querySelectorAll("[data-ng-type]").forEach(function(b){
    b.addEventListener("click", function(){
      ngType = b.getAttribute("data-ng-type");
      ngInput.placeholder = ngType==="id"
        ? "あぼーんしたいIDを入力"
        : (ngType==="name" ? "あぼーんしたい名前を入力（部分一致）"
          : (ngType==="word" ? "本文のあぼーんワードを入力（部分一致）"
                             : "スレタイの言葉（部分一致）"));
      renderAbonePanel();
      ngInput.focus();
    });
  });
  function submitNg(){
    var type = ngType;
    var value = ngInput.value.trim();
    if(type === "id") value = value.replace(/^ID:/i, "").trim();
    if(!value){ ngInput.focus(); return; }
    var dup = ngRules.some(function(r){
      return r.type === type
        && (type === "id"
          ? r.value.toLowerCase() === value.toLowerCase()
          : r.value === value);
    });
    if(dup){
      setAboneStatus(ruleLabel({ type:type, value:value }) + " はもう登録されてるよ。");
      return;
    }
    var found = ngTargetValue(type, value);
    if(found !== null){
      if(addNgRule(type, found) === true) ngInput.value = "";
      return;
    }
    if(type === "title" || !corpusTargets().length){
      setAboneStatus(ruleLabel({ type:type, value:value })
        + " はこのスナップショットで見つからなかったよ。登録してないよ。");
      ngInput.focus();
      return;
    }
    /* not in the preview: check the omitted posts before deciding */
    aboneChecking = true;
    var addBtn = document.getElementById("ngAdd");
    addBtn.disabled = true;
    updateCorpusProgressUi();
    ensureFullCorpus().then(function(result){
      aboneChecking = false;
      addBtn.disabled = false;
      var found2 = ngTargetValue(type, value);
      if(found2 !== null){
        if(addNgRule(type, found2) === true) ngInput.value = "";
      } else if(result.failed){
        setAboneStatus(result.failed + "スレの中略を読み込めなかったので、"
          + ruleLabel({ type:type, value:value }) + " があるか確認できなかったよ。登録してないよ。");
      } else {
        setAboneStatus(ruleLabel({ type:type, value:value })
          + " は全レスを確認しても見つからなかったよ。登録してないよ。");
        ngInput.focus();
      }
    });
  }
  document.getElementById("ngAdd").addEventListener("click", submitNg);
  ngInput.addEventListener("keydown", function(ev){
    if(ev.key === "Enter"){ ev.preventDefault(); submitNg(); }
  });
  document.getElementById("ngClear").addEventListener("click", function(){
    var prevRules = ngRules.slice();
    ngRules = [];
    aboneVersion++;
    lastAddedRule = null;
    aboneMenu = null;
    setAboneStatus("あぼーんを全部解除したよ。");
    render(); refreshAnchor();
    showToast("あぼーんを全部解除したよ（" + prevRules.length + "件）。", function(){
      ngRules = prevRules;
      aboneVersion++;
      setAboneStatus("あぼーん " + ngRules.length + "件を戻したよ。");
      render(); refreshAnchor();
    }, "ng-clear");
  });
  document.getElementById("aboneUndo").addEventListener("click", function(){
    var action = toastUndoAction;
    hideToast();
    if(action) action();
  });
  document.getElementById("aboneToastClose").addEventListener("click", hideToast);

  document.getElementById("anchorClose").addEventListener("click", closeAnchor);
  document.getElementById("anchorBack").addEventListener("click", function(){
    anchorStack.pop();
    showAnchor();
  });
  document.getElementById("anchorBackdrop").addEventListener("click", function(ev){
    if(ev.target === this) closeAnchor();
  });
  document.addEventListener("keydown", function(ev){
    if(ev.key !== "Escape") return;
    if(anchorStack.length) closeAnchor();
    else if(state.openId !== null
        && document.activeElement
        && document.activeElement.id === "tvSearchInput"
        && tvSearchQ){
      tvSearchQ = ""; tvHitIndex = -1; tvJumpPost = null; aboneMenu = null;
      render();
      var tvInput = document.getElementById("tvSearchInput");
      if(tvInput) tvInput.focus();
    }
    else if(state.openId !== null) closeThreadView();
  });

  document.addEventListener("click", function(ev){
    var t = ev.target;
    var favBtn = t.closest ? t.closest("[data-fav]") : null;
    if(favBtn){
      var fid = Number(favBtn.getAttribute("data-fav"));
      var inTv = !!favBtn.closest("#threadView");
      var favBox = favBtn.closest("#hotPanel, #list, #threadView");
      if(favorites[fid]){
        delete favorites[fid];
        favOrder = favOrder.filter(function(x){ return x !== fid; });
      } else {
        favorites[fid] = true;
        if(favOrder.indexOf(fid) < 0) favOrder.push(fid);
      }
      render();
      if(!inTv && favBox && favBox.id){
        var nextFav = document.querySelector(
          '#' + favBox.id + ' [data-fav="' + fid + '"]');
        if(nextFav) nextFav.focus();
      }
      return;
    }
    var abMenu = t.closest ? t.closest("[data-abone-menu]") : null;
    if(abMenu){
      var mtid = Number(abMenu.getAttribute("data-thread"));
      var mn = Number(abMenu.getAttribute("data-num"));
      aboneMenu = (aboneMenu && aboneMenu.threadId===mtid && aboneMenu.n===mn)
        ? null : { threadId:mtid, n:mn };
      render(); refreshAnchor();
      return;
    }
    var abAdd = t.closest ? t.closest("[data-abone-add]") : null;
    if(abAdd){
      var atid = Number(abAdd.getAttribute("data-thread"));
      var an = Number(abAdd.getAttribute("data-num"));
      var ath = null;
      for(var ai=0;ai<DATA.threads.length;ai++)
        if(DATA.threads[ai].id===atid){ ath = DATA.threads[ai]; break; }
      var apost = null;
      ((ath && ath.posts) || []).forEach(function(p){ if(p.n===an) apost = p; });
      if(apost){
        var atype = abAdd.getAttribute("data-abone-add");
        addNgRule(atype, atype==="id" ? apost.pid : apost.name);
      }
      return;
    }
    var histRem = t.closest ? t.closest("[data-history-remove]") : null;
    if(histRem){
      var hid = Number(histRem.getAttribute("data-history-remove"));
      if(isFav(hid)){
        showToast("★お気に入り中だよ。先に★を外してから削除してね。",
                  null, "history");
        return;
      }
      var hCount = viewCounts[hid], hSeq = lastViewedSeq[hid];
      var hRead = readPos[hid];
      var hThread = findThread(hid);
      delete viewCounts[hid];
      delete lastViewedSeq[hid];
      delete readPos[hid];
      render();
      showToast("「" + trunc(hThread ? hThread.title : hid, 30)
        + "」を閲覧履歴から削除したよ。", function(){
          viewCounts[hid] = hCount;
          lastViewedSeq[hid] = hSeq;
          if(hRead) readPos[hid] = hRead;
          render();
        }, "history");
      return;
    }
    var thAsk = t.closest ? t.closest("[data-thread-abone-ask]") : null;
    if(thAsk){
      pendingThreadAbone = Number(thAsk.getAttribute("data-thread-abone-ask"));
      render();
      var doBtn = document.querySelector("[data-thread-abone-do]");
      if(doBtn) doBtn.focus({ preventScroll:true });
      return;
    }
    var thConfirm = t.closest ? t.closest("[data-thread-abone-do]") : null;
    if(thConfirm){
      var cth = findThread(Number(thConfirm.getAttribute("data-thread-abone-do")));
      pendingThreadAbone = null;
      if(cth){
        addNgRule("thread", String(cth.id), cth.title);
        var undoBtn = document.getElementById("aboneUndo");
        if(undoBtn && !undoBtn.hidden) undoBtn.focus();
      }
      return;
    }
    if(t.closest && t.closest("[data-thread-abone-cancel]")){
      pendingThreadAbone = null;
      render();
      var askBtn = document.querySelector("[data-thread-abone-ask]");
      if(askBtn) askBtn.focus({ preventScroll:true });
      return;
    }
    var thAb = t.closest ? t.closest("[data-thread-abone]") : null;
    if(thAb){
      var tht = findThread(Number(thAb.getAttribute("data-thread-abone")));
      if(tht) addNgRule("thread", String(tht.id), tht.title);
      return;
    }
    var thUn = t.closest ? t.closest("[data-thread-unabone-type]") : null;
    if(thUn){
      removeNgRule(thUn.getAttribute("data-thread-unabone-type"),
                   thUn.getAttribute("data-thread-unabone-value"));
      return;
    }
    if(t.closest && t.closest("[data-abone-cancel]")){
      aboneMenu = null;
      render(); refreshAnchor();
      return;
    }
    var ngRem = t.closest ? t.closest("[data-ng-remove]") : null;
    if(ngRem){
      var rule = ngRules[Number(ngRem.getAttribute("data-ng-remove"))];
      if(rule) removeNgRule(rule.type, rule.value);
      return;
    }
    var anchorBtn = t.closest ? t.closest("[data-anchor]") : null;
    if(anchorBtn){
      openAnchor(
        Number(anchorBtn.getAttribute("data-thread")),
        anchorBtn.getAttribute("data-anchor"),
        anchorBtn,
        !!anchorBtn.closest("#anchorSheet")
      );
      return;
    }
    if(t.closest && t.closest("[data-tv-back-norecord]")){
      closeThreadView(false);
      return;
    }
    if(t.closest && t.closest("[data-tv-back]")){
      closeThreadView(true);
      return;
    }
    var modeBtn = t.closest ? t.closest("[data-thread-mode]") : null;
    if(modeBtn){
      threadMode = modeBtn.getAttribute("data-thread-mode");
      suppressReadPos();
      render();
      return;
    }
    var tpBtn = t.closest ? t.closest("[data-thread-page]") : null;
    if(tpBtn && !tpBtn.disabled){
      var curThread = state.openId === null ? null : findThread(state.openId);
      var totalPages = curThread
        ? Math.max(1, Math.ceil(displayPosts(curThread).length / POST_PAGE_SIZE))
        : 1;
      threadPage = Math.min(totalPages - 1, Math.max(0,
        threadPage + (tpBtn.getAttribute("data-thread-page") === "next" ? 1 : -1)));
      aboneMenu = null;
      tvScrollReset = true;
      suppressReadPos();
      if(curThread){
        var pageFirst = displayPosts(curThread)
          .slice(threadPage * POST_PAGE_SIZE, threadPage * POST_PAGE_SIZE + 1);
        if(pageFirst.length){
          readPos[curThread.id] = pageFirst[0].n;
          tvCurrentNum = pageFirst[0].n;
        }
      }
      render();
      return;
    }
    var previewPageBtn = t.closest ? t.closest("[data-thread-preview-page]") : null;
    if(previewPageBtn){
      var pth = state.openId === null ? null : findThread(state.openId);
      if(pth){
        aboneMenu = null;
        var whichPage = previewPageBtn.getAttribute("data-thread-preview-page");
        expandFull(pth, whichPage);
        readPos[pth.id] = whichPage === "last" ? maxLoadedNum(pth) : 1;
        tvCurrentNum = readPos[pth.id];
      }
      return;
    }
    var expandBtn = t.closest ? t.closest("[data-expand-full]") : null;
    if(expandBtn){
      var eth = findThread(Number(expandBtn.getAttribute("data-expand-full")));
      if(eth) expandFull(eth, 0);
      return;
    }
    var collapseBtn = t.closest ? t.closest("[data-collapse-full]") : null;
    if(collapseBtn){
      expandedFull[Number(collapseBtn.getAttribute("data-collapse-full"))] = false;
      threadPage = 0;
      suppressReadPos();
      render();
      return;
    }
    var kidsBtn = t.closest ? t.closest("[data-toggle-children]") : null;
    if(kidsBtn){
      var kkey = kidsBtn.getAttribute("data-toggle-children")
        + ":" + kidsBtn.getAttribute("data-num");
      collapsedPosts[kkey] = !collapsedPosts[kkey];
      render();
      return;
    }
    var openBtn = t.closest ? t.closest("[data-open]") : null;
    if(openBtn){
      var oid = Number(openBtn.getAttribute("data-open"));
      var openThread = findThread(oid);
      openSnapshot = { id:oid, count:viewCounts[oid] || 0,
                       seq:lastViewedSeq[oid] || 0,
                       read:readPos[oid] || null };
      state.openId = oid;
      viewCounts[oid] = (viewCounts[oid] || 0) + 1;
      lastViewedSeq[oid] = ++viewSeq;
      lastThreadBtn = openBtn;
      aboneMenu = null;
      pendingThreadAbone = null;
      tvSearchQ = state.wordQ;
      tvHitIndex = -1;
      tvJumpPost = null;
      tvUnreadAfter = (openSnapshot.read && openThread
          && openSnapshot.read < openThread.res)
        ? openSnapshot.read : null;
      var latestNum = null;
      if(state.wordQ){
        prepareJumpToHit(openThread, state.wordQ);
      } else if(openSnapshot.read && openThread){
        /* 2nd time on: resume where reading left off */
        jumpToPostNum(openThread, openSnapshot.read, false);
      } else if(openThread){
        /* first open: latest post */
        threadPage = expandedFull[oid]
          ? Math.max(0, Math.ceil(openThread.res / POST_PAGE_SIZE) - 1)
          : 0;
        latestNum = maxLoadedNum(openThread);
        tvCurrentNum = latestNum;
        readPos[oid] = latestNum;
        tvPendingScroll = { type:"bottom" };
        suppressReadPos();
      }
      render();
      /* load omitted posts in background: pager, in-thread search,
         anchors and abone then cover the whole thread */
      if(openThread && openThread.full && fullState[openThread.id] !== "done"){
        var resumeNum = (!state.wordQ && openSnapshot.read)
          ? openSnapshot.read : null;
        loadFull(openThread).then(function(){
          if(state.openId !== oid) return;
          if(resumeNum && tvCurrentNum === resumeNum){
            jumpToPostNum(openThread, resumeNum, false);
            render();
          } else if(latestNum !== null && tvCurrentNum === latestNum){
            if(expandedFull[oid])
              threadPage = Math.max(0,
                Math.ceil(openThread.posts.length / POST_PAGE_SIZE) - 1);
            tvPendingScroll = { type:"bottom" };
            suppressReadPos();
            render();
          }
        });
      }
      var backBtn = document.querySelector("#threadView [data-tv-back]");
      if(backBtn) backBtn.focus({ preventScroll:true });
      return;
    }
    var lmBtn = t.closest ? t.closest("[data-load-more]") : null;
    if(lmBtn){
      var keepY = window.scrollY;
      listShown += PAGE_SIZE;
      render();
      window.scrollTo(0, keepY);
      return;
    }
    var nav = t.closest ? t.closest("[data-page]") : null;
    if(nav && !nav.disabled){
      goPage(state.page + (nav.getAttribute("data-page")==="next" ? 1 : -1));
      return;
    }
    var go = t.closest ? t.closest("[data-goto]") : null;
    if(go) goPage(Number(go.getAttribute("data-goto")));
  });


  /* bottom menu */
  document.querySelectorAll("[data-nav]").forEach(function(b){
    b.addEventListener("click", function(){
      var name = b.getAttribute("data-nav");
      if(name === "list" || name === "fav"){
        state.view = name === "fav" ? "fav" : "all";
        setScreen("list");
        resetPage();
        window.scrollTo(0, 0);
      } else {
        setScreen(name);
      }
    });
  });
  document.addEventListener("click", function(ev){
    var t = ev.target;
    if(t.closest && t.closest("[data-hot-toggle]")){
      hotHidden = !hotHidden;
      render();
      return;
    }
    var hs = t.closest ? t.closest("[data-history-sort]") : null;
    if(hs){
      historySort = hs.getAttribute("data-history-sort");
      resetPage();
    }
  });

  /* vertical seekbars */
  wireSeekbar("listSeek", {
    onSeek: function(f){
      var max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, f * Math.max(0, max));
    },
    onTop: function(){ window.scrollTo(0, 0); },
    onBottom: function(){
      window.scrollTo(0, document.documentElement.scrollHeight);
    },
    onDrag: function(d){
      listSeekDragging = d;
      if(!d) updateListSeek();
    }
  });
  var tvSeekRaf = false, tvSeekFrac = null;
  wireSeekbar("tvSeek", {
    onSeek: function(f){
      tvSeekFrac = f;
      if(tvSeekRaf) return;
      tvSeekRaf = true;
      requestAnimationFrame(function(){
        tvSeekRaf = false;
        var t = state.openId === null ? null : findThread(state.openId);
        if(!t || tvSeekFrac === null) return;
        var num = 1 + Math.round(tvSeekFrac * Math.max(0, t.res - 1));
        readPos[t.id] = num;
        jumpToPostNum(t, num, false);
        render();
      });
    },
    onTop: function(){
      var t = state.openId === null ? null : findThread(state.openId);
      if(!t) return;
      readPos[t.id] = 1;
      jumpToPostNum(t, 1, false);
      render();
    },
    onBottom: function(){
      var t = state.openId === null ? null : findThread(state.openId);
      if(!t) return;
      var num = maxLoadedNum(t);
      readPos[t.id] = num;
      jumpToPostNum(t, num, false);
      tvPendingScroll = { type:"bottom" };
      render();
    }
  });
  var listSeekRaf = false;
  window.addEventListener("scroll", function(){
    if(listSeekRaf) return;
    listSeekRaf = true;
    requestAnimationFrame(function(){
      listSeekRaf = false;
      updateListSeek();
    });
  }, { passive:true });
  window.addEventListener("resize", function(){ updateListSeek(); updateTvSeek(); });

  /* track the last-read post while scrolling the thread screen */
  var tvScrollRaf = false;
  threadViewEl.addEventListener("scroll", function(){
    if(tvScrollRaf) return;
    tvScrollRaf = true;
    requestAnimationFrame(function(){
      tvScrollRaf = false;
      var t = state.openId === null ? null : findThread(state.openId);
      if(!t) return;
      var posts = threadViewEl.querySelectorAll(".tv-posts [data-post-num]");
      if(!posts.length) return;
      var bar = threadViewEl.querySelector(".tv-bar");
      var threshold = (bar ? bar.offsetHeight : 0) + 10;
      var current = Number(posts[0].getAttribute("data-post-num"));
      var maxNum = current;
      for(var i=0;i<posts.length;i++){
        var n = Number(posts[i].getAttribute("data-post-num"));
        if(n > maxNum) maxNum = n;
        if(posts[i].getBoundingClientRect().top <= threshold) current = n;
        else break;
      }
      if(threadViewEl.scrollTop + threadViewEl.clientHeight
          >= threadViewEl.scrollHeight - 4)
        current = maxNum;
      tvCurrentNum = current;
      if(Date.now() >= readPosSuppressUntil && readPos[t.id] !== current){
        readPos[t.id] = current;
        syncSettingsSoon();
      }
      updateTvSeek();
    });
  }, { passive:true });

  /* favorites: drag to reorder (pointer events, touch + mouse) */
  document.addEventListener("pointerdown", function(ev){
    var handle = ev.target.closest
      ? ev.target.closest("[data-drag-handle]") : null;
    if(!handle) return;
    var article = handle.closest(".thread[data-tid]");
    var listEl = document.getElementById("list");
    if(!article || !listEl || !listEl.contains(article)) return;
    ev.preventDefault();
    var rows = Array.prototype.slice.call(
      listEl.querySelectorAll(".thread[data-tid]"));
    var startIdx = rows.indexOf(article);
    var centers = rows.map(function(r){
      return r.offsetTop + r.offsetHeight / 2;
    });
    var rowH = article.offsetHeight;
    var startY = ev.clientY;
    var targetIdx = startIdx;
    article.classList.add("dragging");
    rows.forEach(function(r){
      if(r !== article) r.style.transition = "transform .15s ease";
    });
    function onMove(e2){
      var dy = e2.clientY - startY;
      article.style.transform = "translateY(" + dy + "px)";
      var center = centers[startIdx] + dy;
      targetIdx = rows.filter(function(r, i){
        return i !== startIdx && centers[i] < center;
      }).length;
      rows.forEach(function(r, i){
        if(r === article) return;
        var shift = 0;
        if(i > startIdx && i <= targetIdx) shift = -rowH;
        else if(i < startIdx && i >= targetIdx) shift = rowH;
        r.style.transform = shift ? "translateY(" + shift + "px)" : "";
      });
    }
    function onUp(){
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      if(targetIdx !== startIdx){
        var ids = rows.map(function(r){
          return Number(r.getAttribute("data-tid"));
        });
        var moved = ids.splice(startIdx, 1)[0];
        ids.splice(targetIdx, 0, moved);
        /* write the visible order back into the slots those favorites
           occupy in favOrder (hidden ones keep their places) */
        var visible = {};
        ids.forEach(function(id){ visible[id] = true; });
        var k = 0;
        favOrder = favOrder.map(function(id){
          return visible[id] ? ids[k++] : id;
        });
        ids.forEach(function(id){
          if(favOrder.indexOf(id) < 0) favOrder.push(id);
        });
      }
      render();
    }
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  });

  render();
})();

}
(function loadSnapshot(){
  var snapEl = document.getElementById("snapTime");
  fetch("data.json", { cache: "no-cache" })
    .then(function(r){ if(!r.ok) throw new Error("http " + r.status); return r.json(); })
    .then(function(d){
      if(!d || !Array.isArray(d.threads)) throw new Error("bad snapshot");
      DATA = d;
      bootViewer();
    })
    .catch(function(){
      if(snapEl) snapEl.textContent = "スナップショットを読み込めなかったよ。時間をおいて再読み込みしてね。";
    });
})();
