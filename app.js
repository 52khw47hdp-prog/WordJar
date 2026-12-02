/* 词罐 · 看图识词 —— 交互逻辑 */
(function () {
  var WORDS = window.WA_WORDS || [];
  var META = window.WA_META || [];
  var ID2TOPIC = {}, TOPIC_TOTAL = {}, LV_TOTAL = {}, ID2LV = {};
  var LV_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  (function () {
    for (var i = 0; i < WORDS.length; i++) {
      var w = WORDS[i];
      ID2TOPIC[w[1]] = w[5];
      TOPIC_TOTAL[w[5]] = (TOPIC_TOTAL[w[5]] || 0) + 1;
      if (w[6]) { LV_TOTAL[w[6]] = (LV_TOTAL[w[6]] || 0) + 1; ID2LV[w[1]] = w[6]; }
    }
  })();
  var grid = document.getElementById('grid');
  var chips = document.getElementById('chips');
  var lvchips = document.getElementById('lvchips');
  var search = document.getElementById('q');
  var titleEl = document.getElementById('title');
  var countEl = document.getElementById('count');
  var sentinel = document.getElementById('sentinel');

  var state = { topic: 'all', lv: 'all', q: '' };
  var list = [];
  var shown = 0;
  var totalInView = 0;
  var BATCH = 120;
  var audio = new Audio();
  audio.preload = 'auto';

  /* 用户自定义图：id -> { v: [图片地址...], i: 当前下标 } */
  var OVR = {};
  var MAXC = 3;

  /* ---------- 本地存储：localStorage（file:// 下 IndexedDB 不可用） ---------- */
  var KEY = 'guang.atlas.imgs.v1';
  var LS = null;
  try {
    LS = window.localStorage;
    LS.setItem(KEY + '.probe', '1');
    LS.removeItem(KEY + '.probe');
  } catch (e) { LS = null; }

  function loadAll() {
    if (!LS) return {};
    try { return JSON.parse(LS.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveAll() {
    if (!LS) return false;
    try { LS.setItem(KEY, JSON.stringify(OVR)); return true; } catch (e) { return false; }
  }

  function persist(id) {
    if (!(OVR[id] && OVR[id].v && OVR[id].v.length)) delete OVR[id];
    if (!saveAll()) toast('浏览器本地存储满了：先导出备份，再删掉几张自定义图');
    updateCount();
  }

  function updateCount() {
    var n = 0;
    for (var k in OVR) if (OVR[k] && OVR[k].v && OVR[k].v.length) n++;
    var el = document.getElementById('edited-n');
    if (el) el.textContent = n ? '已换图 ' + n : '';
    if (el) el.style.display = n ? 'inline-block' : 'none';
    var mn = document.getElementById('mine-n');
    if (mn) mn.textContent = n ? String(n) : '0';
    var dn = document.getElementById('done-n');
    var done = countMastered();
    if (dn) dn.textContent = String(done);

    var pf = document.getElementById('prog-fill');
    var pgn = document.getElementById('prog-n');
    var prog = document.getElementById('prog');
    if (pf && pgn) {
      var tot = WORDS.length || 1;
      var pct = done / tot * 100;
      pf.style.width = (done && pct < 0.6 ? 0.6 : pct) + '%';
      pgn.textContent = done ? (pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)) + '%' : '0%';
      if (prog) prog.title = '已掌握 ' + done + ' / ' + tot + ' 个单词';
    }
    var an = document.getElementById('all-n');
    if (an) an.textContent = String(WORDS.length - countMastered());
    updateChipBars(done);
  }

  /* 每个分类按钮内按"已掌握比例"填充进度 */
  function updateChipBars(gDone) {
    var dones = {}, n = typeof gDone === 'number' ? gDone : countMastered();
    for (var k in MASTERED) {
      if (!MASTERED[k]) continue;
      var t = ID2TOPIC[k];
      if (t) dones[t] = (dones[t] || 0) + 1;
    }
    var list = document.querySelectorAll('#chips .chip');
    for (var i = 0; i < list.length; i++) {
      var c = list[i], tp = c.dataset.topic, f = c.querySelector('.cfill');
      if (!f) continue;
      var tot, dn;
      if (tp === 'all' || tp === 'mastered') { tot = WORDS.length; dn = n; }
      else { tot = TOPIC_TOTAL[tp] || 0; dn = dones[tp] || 0; }
      var pct = tot ? dn / tot * 100 : 0;
      f.style.width = (dn && pct < 0.6 ? 0.6 : pct) + '%';
      var isFull = !!(tot && dn >= tot);
      if (tp !== 'mastered') {
        var ct = c.querySelector('.ct');
        if (ct) ct.textContent = (c.dataset.zh || '') + (isFull ? ' 🌟' : '');
      }
      c.classList.toggle('full', isFull && tp !== 'mastered');
      c.title = (c.dataset.zh || '') + ' · 已掌握 ' + dn + ' / ' + tot + (isFull ? ' · 已学完' : '');
    }

    var dlv = {};
    for (var id in MASTERED) {
      if (!MASTERED[id]) continue;
      var lv = ID2LV[id];
      if (lv) dlv[lv] = (dlv[lv] || 0) + 1;
    }
    var llist = document.querySelectorAll('#lvchips .chip');
    for (var j = 0; j < llist.length; j++) {
      var lc = llist[j], lk = lc.dataset.lv, lf = lc.querySelector('.cfill');
      if (!lf) continue;
      var ltot = (lk === 'all') ? WORDS.length : (LV_TOTAL[lk] || 0);
      var ldn = (lk === 'all') ? n : (dlv[lk] || 0);
      var lp = ltot ? ldn / ltot * 100 : 0;
      lf.style.width = (ldn && lp < 0.6 ? 0.6 : lp) + '%';
      var ln = lc.querySelector('.n');
      if (ln) ln.textContent = String(Math.max(0, ltot - ldn));
      lc.title = (lk === 'all' ? '全部难度' : lk) + ' · 已掌握 ' + ldn + ' / ' + ltot;
    }
  }

  /* ---------- 已掌握 ---------- */
  var KEY2 = 'guang.atlas.mastered.v1';
  var MASTERED = {};

  function loadMastered() {
    if (!LS) return {};
    try {
      var a = JSON.parse(LS.getItem(KEY2) || '[]');
      var o = {};
      if (a && a.length) a.forEach(function (id) { o[id] = 1; });
      return o;
    } catch (e) { return {}; }
  }

  function saveMastered() {
    if (!LS) return;
    var arr = Object.keys(MASTERED).filter(function (k) { return MASTERED[k]; });
    try { LS.setItem(KEY2, JSON.stringify(arr)); } catch (e) { }
  }

  function countMastered() {
    var n = 0;
    for (var k in MASTERED) if (MASTERED[k]) n++;
    return n;
  }

  function imgSrc(id) {
    var o = OVR[id];
    if (o && o.v && o.v.length) {
      var u = o.v[o.i || 0];
      if (u) return u;
    }
    return 'img/' + id + '.webp';
  }

  /* ---------- 导航 ---------- */
  function buildChips() {
    var total = WORDS.length;
    var html = '<button class="chip on" data-topic="all" data-zh="全部"><i class="cfill"></i>' +
      '<span class="ct">全部</span><span class="n" id="all-n">' + total + '</span></button>';
    html += '<button class="chip done" data-topic="mastered" data-zh="已掌握"><i class="cfill"></i>' +
      '<span class="ct">已掌握</span><span class="n" id="done-n">0</span></button>';
    META.forEach(function (m) {
      html += '<button class="chip" data-topic="' + m.k + '" data-zh="' + m.zh + '"><i class="cfill"></i>' +
        '<span class="ct">' + m.zh + '</span><span class="n">' + m.n + '</span></button>';
    });
    chips.innerHTML = html;
    chips.addEventListener('click', function (e) {
      var c = e.target.closest('.chip');
      if (!c) return;
      var t = c.dataset.topic;
      if (t === state.topic) return;
      state.topic = t;
      [].forEach.call(chips.children, function (x) { x.classList.toggle('on', x === c); });
      c.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      refresh(true);
    });
  }

  function buildLvChips() {
    if (!lvchips) return;
    var html = '<button class="chip on" data-lv="all"><i class="cfill"></i>' +
      '<span class="ct">不限</span><span class="n">' + WORDS.length + '</span></button>';
    LV_ORDER.forEach(function (k) {
      if (!LV_TOTAL[k]) return;
      html += '<button class="chip" data-lv="' + k + '"><i class="cfill"></i>' +
        '<span class="ct">' + k + '</span><span class="n">' + LV_TOTAL[k] + '</span></button>';
    });
    lvchips.insertAdjacentHTML('beforeend', html);
    lvchips.addEventListener('click', function (e) {
      var c = e.target.closest('.chip');
      if (!c || !c.dataset.lv) return;
      if (c.dataset.lv === state.lv) return;
      state.lv = c.dataset.lv;
      [].forEach.call(lvchips.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', x === c); });
      refresh(true);
    });
  }

  function topicLabel(k) {
    if (k === 'mine') return '我的换图';
    if (k === 'mastered') return '已掌握';
    for (var i = 0; i < META.length; i++) if (META[i].k === k) return META[i].zh;
    return k;
  }

  /* ---------- 筛选 ---------- */
  function rank(list, q) {
    if (!q) return list;
    var scored = list.map(function (i) {
      var w = WORDS[i][0].toLowerCase(), zh = WORDS[i][3] || '';
      var s;
      if (w === q) s = 0;
      else if (w.indexOf(q) === 0) s = 1;
      else if (w.split(' ').some(function (t) { return t.indexOf(q) === 0; })) s = 2;
      else if (w.indexOf(q) > -1) s = 3;
      else s = zh.indexOf(q) > -1 ? 4 : 5;
      return { i: i, s: s, l: w.length };
    });
    scored.sort(function (a, b) { return a.s - b.s || a.l - b.l; });
    return scored.map(function (x) { return x.i; });
  }

  function compute() {
    var q = state.q.trim().toLowerCase();
    list = [];
    for (var i = 0; i < WORDS.length; i++) {
      var w = WORDS[i];
      if (state.topic === 'mine') {
        var o = OVR[w[1]];
        if (!(o && o.v && o.v.length)) continue;
      } else if (state.topic === 'mastered') {
        if (!MASTERED[w[1]]) continue;
      } else {
        if (MASTERED[w[1]]) continue;
        if (state.topic !== 'all' && w[5] !== state.topic) continue;
      }
      if (state.lv !== 'all' && (w[6] || '') !== state.lv) continue;
      if (q) {
        var lw = w[0].toLowerCase();
        if (lw.indexOf(q) < 0 && (w[3] || '').indexOf(q) < 0) continue;
      }
      list.push(i);
    }
    list = rank(list, q);
  }

  function refresh(toTop) {
    compute();
    shown = 0;
    totalInView = list.length;
    grid.innerHTML = '';
    closeAll();
    titleEl.textContent = (state.topic === 'all' ? '全部单词' : topicLabel(state.topic)) + (state.lv === 'all' ? '' : ' · ' + state.lv);
    renderCount();
    if (!list.length) {
      grid.innerHTML = '<div class="empty">' +
        (state.topic === 'mastered' ? '还没有标记过已掌握的单词。翻到单词那面，点右上角的 ✕ 就会收进这里。' :
          '没有找到相关单词，换个关键词试试？') + '</div>';
      return;
    }
    if (toTop) window.scrollTo({ top: 0, behavior: 'smooth' });
    more();
  }

  function renderCount() {
    countEl.textContent = state.q ? '搜到 ' + totalInView + ' 个' : totalInView + ' 个词';
  }

  /* ---------- 渲染 ---------- */
  function cardHTML(index) {
    var w = WORDS[index];
    var len = w[0].length;
    var cls = len > 16 ? ' xlong' : (len > 11 ? ' long' : '');
    var zh = w[3] || '';
    var pos = w[4] || '';
    var id = w[1];
    var hasOwn = !!(OVR[id] && OVR[id].v && OVR[id].v.length);
    return '<div class="card' + (hasOwn ? ' edited' : '') + '" role="button" tabindex="0" data-i="' + index + '" aria-label="' + esc(w[0]) + '">' +
      '<div class="inner">' +
      '<div class="face front"><img loading="lazy" decoding="async" src="' + esc(imgSrc(id)) + '" alt="' + esc(w[0]) + '">' +
      '<span class="snd"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9v6h3l5 4V5L7 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg></span>' +
      '<span class="edit" role="button" aria-label="换图"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h4l10-10-4-4L4 16v4z"/><path d="M14.5 5.5l4 4"/></svg></span>' +
      '</div>' +
      '<div class="face back">' +
      '<span class="w' + cls + '">' + esc(w[0]) + '</span>' +
      (w[2] ? '<span class="p">' + esc(w[2]) + '</span>' : '') +
      '<span class="z">' + (pos ? '<i class="pos">' + esc(pos) + '</i> ' : '') + esc(zh) + '</span>' +
      '<span class="dot"></span>' +
      '</div></div>' +
      '<span class="know' + (MASTERED[id] ? ' undo' : '') + '" role="button" aria-label="' + (MASTERED[id] ? '放回图鉴' : '标记已掌握') + '">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">' +
      (MASTERED[id] ? '<path d="M4 10a8 8 0 1 1 2.4 5.7"/><path d="M4 15V10h5"/>' : '<path d="M6 6l12 12M18 6L6 18"/>') +
      '</svg></span>' +
      '</div>';
  }

  function more() {
    if (shown >= list.length) return;
    var end = Math.min(shown + BATCH, list.length);
    var buf = '';
    for (var i = shown; i < end; i++) buf += cardHTML(list[i]);
    grid.insertAdjacentHTML('beforeend', buf);
    shown = end;
  }

  /* 转义与富文本清洗统一放在 safe.js，四页共用一份实现（2026-12-02 · 富文本安全 t7）
     这份原先是三份里最简的（只转 & < > "，且 String(s) 遇到 null 会得到 "null"）。
     现在与 study.js / build.js 用同一个 WDesc。
     兜底：safe.js 缺失时退化为全转义（安全侧），并留一条 console 提示便于排查。 */
  var esc = (typeof window !== 'undefined' && window.WDesc) || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  if (typeof window !== 'undefined' && !window.WDesc && window.console) {
    console.warn('[词罐] safe.js 未加载，转义已使用内置兜底实现。');
  }

  /* ---------- 翻转 + 发音 ---------- */
  function closeAll() {
    var open = grid.querySelectorAll('.card.flip');
    [].forEach.call(open, function (c) { c.classList.remove('flip'); });
    repeatLeft = 0;
    audio.pause();
  }

  var repeatLeft = 0;

  function play(index, times) {
    var id = WORDS[index][1];
    repeatLeft = Math.max(0, (times || 1) - 1);
    audio.pause();
    audio.src = 'audio/' + id + '.mp3';
    audio.currentTime = 0;
    markLive(true);
    var p = audio.play();
    if (p && p.catch) p.catch(function () { markLive(false); repeatLeft = 0; });
  }

  var liveDot = null;
  function markLive(on) {
    if (liveDot) { liveDot.classList.remove('live'); liveDot = null; }
    if (!on) return;
    var card = grid.querySelector('.card.flip');
    if (!card) return;
    liveDot = card.querySelector('.dot');
    if (liveDot) liveDot.classList.add('live');
  }

  audio.addEventListener('ended', function () {
    if (repeatLeft > 0) {
      repeatLeft--;
      audio.currentTime = 0;
      var p = audio.play();
      if (p && p.catch) p.catch(function () { markLive(false); repeatLeft = 0; });
      return;
    }
    markLive(false);
  });
  audio.addEventListener('playing', function () { markLive(true); });
  audio.addEventListener('pause', function () { markLive(false); });

  function flipCard(card) {
    if (card.classList.contains('flip')) {
      card.classList.remove('flip');
      repeatLeft = 0;
      audio.pause();
      return;
    }
    closeAll();
    card.classList.add('flip');
    play(+card.dataset.i, 3);
  }

  var lpTimer = null, lpFired = false;

  grid.addEventListener('pointerdown', function (e) {
    var card = e.target.closest('.card');
    if (!card || e.pointerType === 'mouse') return;
    lpFired = false;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(function () {
      lpFired = true;
      openEditor(+card.dataset.i);
    }, 480);
  });

  ['pointerup', 'pointercancel', 'pointermove', 'pointerleave'].forEach(function (ev) {
    grid.addEventListener(ev, function () { clearTimeout(lpTimer); });
  });

  grid.addEventListener('click', function (e) {
    var card = e.target.closest('.card');
    if (!card) return;
    if (e.target.closest('.know')) { toggleMastered(+card.dataset.i, card); return; }
    if (e.target.closest('.edit')) { openEditor(+card.dataset.i); return; }
    if (lpFired) { lpFired = false; return; }
    flipCard(card);
  });

  grid.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target.closest('.card');
    if (!card) return;
    e.preventDefault();
    flipCard(card);
  });

  /* ---------- 换图面板 ---------- */
  var ed = null, edIndex = -1, edInput = null;

  function buildEditor() {
    var el = document.createElement('div');
    el.className = 'ed';
    el.hidden = true;
    el.innerHTML =
      '<div class="ed-mask"></div>' +
      '<div class="ed-panel" role="dialog" aria-modal="true">' +
        '<div class="ed-head">' +
          '<div class="ed-title"><span class="ed-w"></span><span class="ed-p"></span><span class="ed-z"></span></div>' +
          '<button class="ed-close" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="ed-stage"><div class="ed-frame"><img alt=""><span class="ed-badge">图库候选</span><div class="ed-ovl" hidden><span class="ed-sp"></span><b class="ed-otxt">搜图中…</b></div></div><span class="ed-cap"></span></div>' +
        '<div class="ed-slots"></div>' +
        '<div class="ed-tools">' +
          '<button data-act="file">从电脑选图</button>' +
          '<button data-act="baidu" class="src">百度搜图</button>' +
          '<button data-act="sogou" class="src">搜狗搜图</button>' +
          '<button data-act="bing" class="src">Bing 搜图</button>' +
        '</div>' +
        '<div class="ed-baidubar" hidden>' +
          '<div class="ed-qrow">' +
            '<input class="ed-q" type="text" placeholder="搜不到想要的图？自己输入关键词试试，如 month calendar">' +
            '<button data-act="qgo" class="mini">搜</button>' +
          '</div>' +
          '<div class="ed-qhint">搜不到想要的图？自己输入关键词试试，改完点「搜」</div>' +
          '<div class="ed-loading" hidden><span class="ed-lbar"><i></i></span><span class="ed-ltxt">正在搜图…</span></div>' +
          '<div class="ed-thumbs" hidden></div>' +
          '<div class="ed-acts">' +
            '<button data-act="use" class="use-big">确认用这张（等待几秒，页面会自动更新替换图片）</button>' +
          '</div>' +
        '</div>' +
        '<div class="ed-foot">' +
          '<span class="ed-note">原图 + 最多 3 张自定义，点缩略图切换</span>' +
          '<div class="ed-more"><button data-act="export">导出备份</button><button data-act="import">导入备份</button></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el);

    edInput = document.createElement('input');
    edInput.type = 'file';
    edInput.accept = 'image/*';
    edInput.style.display = 'none';
    document.body.appendChild(edInput);

    edInput.addEventListener('change', function () {
      if (edInput.files && edInput.files[0]) fromFile(edInput.files[0]);
      edInput.value = '';
    });

    el.addEventListener('click', function (e) {
      if (e.target.closest('.ed-mask') || e.target.closest('.ed-close')) { closeEditor(); return; }
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.dataset.act;
      if (act === 'file') edInput.click();
      else if (act === 'paste') toast('直接 Ctrl+V 粘贴，或把图片拖到这里');
      else if (act === 'url') { el.querySelector('.ed-urlbox').hidden = !el.querySelector('.ed-urlbox').hidden; }
      else if (act === 'urlgo') {
        var v = el.querySelector('.ed-urlbox input').value.trim();
        if (v) addVariant(v);
      } else if (act === 'baidu') startBaidu({ src: 'baidu' });
      else if (act === 'sogou') startBaidu({ src: 'sogou' });
      else if (act === 'bing') startBaidu({ src: 'bing' });
      else if (act === 'qgo') {
        var qv = (el.querySelector('.ed-q').value || '').trim();
        startBaidu({ q: qv || bWord() });
      } else if (act === 'use') useBaidu();
      else if (act === 'export') exportBackup();
      else if (act === 'import') importBackup();
    });

    el.addEventListener('dragover', function (e) { e.preventDefault(); });
    el.addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && /image/.test(f.type)) fromFile(f);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && ed && !ed.hidden) closeEditor();
    });

    document.addEventListener('paste', function (e) {
      if (!ed || ed.hidden) return;
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') === 0) {
          fromFile(items[i].getAsFile());
          e.preventDefault();
          return;
        }
      }
    });


    el.querySelector('.ed-thumbs').addEventListener('click', function (e) {
      var th = e.target.closest('.th');
      if (th) pickThumb(+th.dataset.i);
    });

    el.querySelector('.ed-q').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var v = (this.value || '').trim();
      startBaidu({ q: v || bWord() });
    });

    /* 生产默认没有本机搜图服务：三个搜图入口从一开始就不渲染，
       避免面板先闪一下「百度搜图 / 搜狗搜图 / Bing 搜图」再消失。
       开发者在上面把 SVC 打开后，它们会自动回到工具栏。 */
    if (!svcOn()) hideSrcButtons(el);

    return el;
  }

  /* ---------- 在线搜图：多关键词搜 + 相关度排序 + 候选缩略图 ----------
     本机找图服务（启动找图服务.bat）只是开发者自己补图时的工具：正式用户——尤其手机用户——
     不可能去运行本机脚本，所以这里默认关闭，生产路径不连任何本机端口。
     开发者要在本机启用，把它改成 'http://localhost:8787'（端口见那个 .bat）。 */
  var SVC = '';
  var bState = null;

  var lastSrc = 'baidu';

  function srcName(s) {
    return s === 'sogou' ? '搜狗' : (s === 'bing' ? 'Bing' : '百度');
  }

  function setSearching(on, src) {
    if (!ed) return;
    var ld = ed.querySelector('.ed-loading');
    var ov = ed.querySelector('.ed-ovl');
    var th = ed.querySelector('.ed-thumbs');
    if (ld) ld.hidden = !on;
    if (ov) ov.hidden = !on;
    if (th && on) th.hidden = true;
    if (on) {
      var lt = ed.querySelector('.ed-ltxt');
      var ot = ed.querySelector('.ed-otxt');
      var tip = '正在通过' + srcName(src) + '搜图…';
      if (lt) lt.textContent = tip;
      if (ot) ot.textContent = tip;
    }
  }

  function srcLabel(s) {
    return s === 'sogou' ? '搜狗图' : (s === 'bing' ? 'Bing 图' : '百度图');
  }

  function svcOn() { return !!SVC; }

  function svcSearch(q, pn, src) {
    if (!svcOn()) return Promise.resolve({ items: [] });
    return fetch(SVC + '/search?w=' + encodeURIComponent(q) + '&pn=' + (pn || 0) +
      '&src=' + encodeURIComponent(src || 'baidu'), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http'); return r.json(); });
  }

  // 命中这些词的多半是单词卡片 / 课件 / 手抄报，不是能望文生义的图，往后排
  var BNOISE = ['单词', '音标', '怎么读', '读音', '发音', '释义', '例句', '翻译', '词典',
    '背诵', '速记', '考点', '语法', '手抄报', '闪卡', '拼写', '英语学习', '课件', '教案',
    '习题', '词汇表', 'vocabulary', 'flashcard', 'pronunciation', 'dictionary', 'worksheet',
    'lesson', 'how to say', 'word list', 'ppt'];

  function bGloss() {
    var w = WORDS[edIndex];
    var zh = (w[3] || '').split(/[；;，,、。\/]/)[0].replace(/^[（(【\[].*?[)）】\]]/, '').trim();
    return zh || '';
  }

  function bWord() { return WORDS[edIndex][0]; }

  // 抽象词的参照词（hints.js），比如 month → 日历 calendar
  function bHint() {
    var map = window.WA_HINT || {};
    return map[bWord().toLowerCase()] || '';
  }

  function bKey(it) {
    var u = it.t || it.m || '';
    var m = /u=(\d+,\d+)/.exec(u);   // 百度图片 URL 里的唯一编号
    return m ? m[1] : u;
  }

  // 太扁或太长的图多半是横幅、长截图、排版卡片，先剔掉
  function bAspectOK(it) {
    var m = /[?&]w=(\d+)/.exec(it.t || '');
    var h = /[?&]h=(\d+)/.exec(it.t || '');
    if (!m || !h) return true;
    var r = (+m[1]) / (+h[1]);
    if (!r || !isFinite(r)) return true;
    return r <= 2.3 && r >= 0.43;
  }

  function bScore(it, word, zh, hint) {
    var t = it.title || '', tl = t.toLowerCase(), s = 0;
    var wl = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('(^|[^a-z])' + wl + '([^a-z]|$)').test(tl)) s += 9;
    else if (tl.indexOf(wl) > -1) s += 4;
    if (zh && t.indexOf(zh) > -1) s += 4;
    if (hint) {
      var parts = hint.split(' ');
      for (var pi = 0; pi < parts.length; pi++) {
        if (parts[pi] && t.indexOf(parts[pi]) > -1) { s += 5; break; }
      }
    }
    for (var i = 0; i < BNOISE.length; i++) {
      if (tl.indexOf(BNOISE[i]) > -1) { s -= 12; break; }
    }
    if (!t.trim()) s -= 2;
    else if (t.trim().length <= 6) s -= 4;                    // 标题只有一两个词，多半是单词卡片
    if (/data-id|<p>/i.test(t)) s -= 8;                       // 抓下来的残缺 HTML 标题
    s += Math.max(0, 14 - (it.rank || 0)) * 0.4;   // 同一个搜索里越靠前越可信
    return s;
  }

  function bMerge(pools) {
    var seen = {}, out = [];
    pools.forEach(function (p) {
      (p.items || []).forEach(function (it, k) {
        if (!it || !(it.t || it.m) || !bAspectOK(it)) return;
        var key = bKey(it);
        if (seen[key]) return;
        seen[key] = 1;
        out.push({ t: it.t, m: it.m, title: it.title || '', src: it.src || '', q: p.q, rank: k });
      });
    });
    return out;
  }

  function bLoad() {
    var st = bState;
    return Promise.all(st.qs.map(function (q) {
      return svcSearch(q, st.pn[q] || 0, st.src)
        .then(function (d) { return { q: q, items: (d && d.items) || [] }; })
        .catch(function () { return { q: q, items: [] }; });
    })).then(function (pools) {
      if (st !== bState) return 0;
      var word = bWord(), zh = bGloss(), hint = st.hint || '', have = {}, fresh = [];
      st.items.forEach(function (it) { have[bKey(it)] = 1; });
      bMerge(pools).forEach(function (it) {
        var k = bKey(it);
        if (have[k]) return;
        have[k] = 1;
        it.score = bScore(it, word, zh, hint);
        fresh.push(it);
      });
      st.items = st.items.concat(fresh);
      st.items.sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
      pools.forEach(function (p) { st.pn[p.q] = (st.pn[p.q] || 0) + 30; });
      return fresh.length;
    });
  }

  function startBaidu(opt) {
    opt = opt || {};
    var src = opt.src || lastSrc || 'baidu';
    lastSrc = src;

    /* 没有本机服务：一个字都不往网络上发，也不进「搜索中」状态，直接给可读的降级提示。
       放在最前面，是为了避免 UI 先闪一下搜索中再被撤掉。 */
    if (!svcOn()) { serviceOffline(src); return; }

    var word = bWord(), zh = bGloss(), qs;
    if (opt.q) qs = [opt.q];
    else if (opt.mode === 'en') qs = [word];
    else if (opt.mode === 'zh') qs = [zh || word];
    else {
      var h = bHint();
      if (h) qs = [word + ' ' + h, word];
      else qs = zh ? [word + ' ' + zh, word] : [word];
    }
    qs = qs.filter(function (q, i) { return q && qs.indexOf(q) === i; });

    bState = { src: src, qs: qs, items: [], idx: 0, pn: {}, busy: true, hint: opt.q ? '' : bHint() };
    qs.forEach(function (q) { bState.pn[q] = 0; });

    ['use', 'qgo'].forEach(function (a) {
      var b = ed.querySelector('[data-act="' + a + '"]');
      if (b) b.style.display = '';
    });
    var thumbs = ed.querySelector('.ed-thumbs');
    ed.querySelector('.ed-baidubar').hidden = false;
    ed.querySelector('.ed-q').value = qs[0];
    thumbs.innerHTML = '';
    thumbs.hidden = true;
    ed.querySelector('.ed-frame').classList.add('on');
    setSearching(true, src);
    ed.querySelector('.ed-badge').textContent = srcLabel(src) + '搜索中…';
    ed.querySelector('.ed-cap').textContent = '正在搜「' + qs.join(' / ') + '」';

    fetch(SVC + '/ping', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('svc'); return bLoad(); })
      .then(function () {
        bState.busy = false;
        setSearching(false);
        if (!bState.items.length) throw new Error('empty');
        renderThumbs();
        renderBaidu();
        toast('找到 ' + bState.items.length + ' 张候选，点下面缩略图挑一张');
      })
      .catch(function (err) {
        if (!bState) return;
        bState.busy = false;
        setSearching(false);
        if (err && err.message === 'svc') { bState = null; serviceDown(qs[0]); }
        else noResult();
      });
  }

  function noResult() {
    ed.querySelector('.ed-cap').textContent =
      '这个说法没搜到合适的图。把上面关键词换成更具体的，比如「month calendar」「bank 河岸」，再点「搜」。';
  }

  function renderThumbs() {
    if (!bState) return;
    var box = ed.querySelector('.ed-thumbs');
    var buf = '';
    bState.items.forEach(function (it, i) {
      buf += '<button class="th" data-i="' + i + '" title="' + esc(it.title || '') + '">' +
        '<img loading="lazy" src="' + esc(it.t || it.m) + '" alt=""></button>';
    });
    box.innerHTML = buf;
    box.hidden = !bState.items.length;
  }

  function renderBaidu() {
    if (!bState) return;
    var it = bState.items[bState.idx];
    if (!it) return;
    ed.querySelector('.ed-stage img').src = it.m || it.t;
    ed.querySelector('.ed-badge').textContent = srcLabel(bState.src) + ' · 点缩略图换';
    ed.querySelector('.ed-cap').textContent =
      (bState.hint ? '已自动带上参照词「' + bState.hint + '」 · ' : '') +
      '共 ' + bState.items.length + ' 张候选 · 点缩略图挑一张';
    var ths = ed.querySelectorAll('.ed-thumbs .th');
    for (var i = 0; i < ths.length; i++) ths[i].classList.toggle('on', +ths[i].dataset.i === bState.idx);
    var sel = ed.querySelector('.ed-thumbs .th.on');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function pickThumb(i) {
    if (!bState || bState.busy) return;
    if (i < 0 || i >= bState.items.length) return;
    bState.idx = i;
    renderBaidu();
  }

  function stepBaidu(dir) {
    if (!bState) return;
    if (bState.busy) { toast('正在搜图，稍等'); return; }
    var n = bState.idx + dir;
    if (n < 0) n = 0;
    if (n < bState.items.length) { bState.idx = n; renderBaidu(); return; }
    bState.busy = true;
    ed.querySelector('.ed-cap').textContent = '再找一些…';
    bLoad().then(function (added) {
      if (!bState) return;
      bState.busy = false;
      if (added && n < bState.items.length) { bState.idx = n; renderThumbs(); renderBaidu(); }
      else {
        bState.idx = 0;
        renderThumbs();
        renderBaidu();
        toast('这批看完了，回到第 1 张');
      }
    }).catch(function () {
      if (!bState) return;
      bState.busy = false;
      bState.idx = 0;
      renderBaidu();
      toast('没有更多了，回到第 1 张');
    });
  }

  function useBaidu() {
    if (!bState) return;
    var it = bState.items[bState.idx];
    if (!it) return;
    var idx = edIndex;
    if (idx < 0) return;
    var src = it.m || it.t;
    var word = WORDS[idx][0];

    closeEditor();
    toast('「' + word + '」的新图已收下，后台保存中…');

    fetch(SVC + '/img?u=' + encodeURIComponent(src), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('img'); return r.blob(); })
      .then(function (b) {
        var u = URL.createObjectURL(b);
        shrink(u, function () {
          URL.revokeObjectURL(u);
          toast(word + ' 已换上这张新图');
        }, idx);
      })
      .catch(function () {
        addVariant(src, idx);
        toast(word + ' 已换上这张新图（网络图，存的是链接）');
      });
  }

  function openBaiduWeb() {
    var q = (ed.querySelector('.ed-q').value || '').trim() || (bState ? bState.qs[0] : bGloss());
    window.open('https://image.baidu.com/search/index?tn=baiduimage&word=' + encodeURIComponent(q), '_blank');
  }

  /* 收起三个「在线搜图」入口。生产默认无本机服务，留着就是三个死按钮。 */
  function hideSrcButtons(edEl) {
    if (!edEl) return;
    ['baidu', 'sogou', 'bing'].forEach(function (a) {
      var b = edEl.querySelector('[data-act="' + a + '"]');
      if (b) b.hidden = true;
    });
  }

  /* 本机找图服务未启用（生产默认）：给出可读提示 + 明确还能做什么，不留空白、不提 .bat */
  function serviceOffline(src) {
    if (!ed) return;
    /* ① 收起「百度搜图 / 搜狗搜图 / Bing 搜图」三个入口：生产环境它们点开也只有一句「没开」，
          留着就是三个死按钮。换图的真实可用路径是选图 / 拖入 / 粘贴。 */
    hideSrcButtons(ed);
    /* ② 搜索框、候选缩略图、「确认用这张」一并收起 */
    ed.querySelector('.ed-baidubar').hidden = true;
    ed.querySelector('.ed-thumbs').innerHTML = '';
    ed.querySelector('.ed-thumbs').hidden = true;
    ed.querySelector('.ed-badge').textContent = '';
    ed.querySelector('.ed-frame').classList.remove('on');
    setSearching(false);
    /* ③ 一句话告诉用户「还能怎么换图」，而不是告诉他有个功能用不了 */
    ed.querySelector('.ed-cap').textContent =
      '想换这张词的图：点「从电脑选图」、把图片拖进来，或者直接 Ctrl+V 粘贴。' +
      '换好的图只存在你自己的浏览器里。';
  }

  /* 开发者本机服务开着但连不上（只在 SVC 被手动启用时可能走到）：同样不提让用户跑 .bat */
  function serviceDown(q) {
    if (!ed) return;
    ed.querySelector('.ed-baidubar').hidden = false;
    ed.querySelector('.ed-thumbs').hidden = true;
    ['prev', 'next', 'use', 'qgo', 'qen', 'qzh'].forEach(function (a) {
      var b = ed.querySelector('[data-act="' + a + '"]');
      if (b) b.style.display = 'none';
    });
    ed.querySelector('.ed-badge').textContent = '';
    ed.querySelector('.ed-frame').classList.remove('on');
    ed.querySelector('.ed-cap').textContent =
      '在线搜图暂时连不上。可以「从电脑选图」、把图片拖进来，或者 Ctrl+V 粘贴来换图。';
    toast('在线搜图暂时不可用，可以选图 / 拖入 / 粘贴来换图');
  }

  function openEditor(index) {
    if (!ed) ed = buildEditor();
    edIndex = index;
    bState = null;
    var w = WORDS[index];
    audio.pause();
    ed.querySelector('.ed-w').textContent = w[0];
    ed.querySelector('.ed-p').textContent = w[2] || '';
    ed.querySelector('.ed-z').textContent = (w[4] ? w[4] + ' ' : '') + (w[3] || '');
    ed.classList.remove('hide');
    ed.hidden = false;
    document.body.classList.add('lock');
    renderEditor();
    /* 打开面板就直接用百度搜图开搜，省一次点击 */
    startBaidu({ src: 'baidu' });
  }

  function closeEditor() {
    if (!ed) return;
    ed.hidden = true;
    edIndex = -1;
    bState = null;
    document.body.classList.remove('lock');
  }

  function renderEditor() {
    if (!ed || ed.hidden) return;
    var w = WORDS[edIndex];
    var id = w[1];
    var o = OVR[id] || { v: [], i: 0 };
    var cur = o.v.length ? o.v[o.i || 0] : null;

    var stageImg = ed.querySelector('.ed-stage img');
    stageImg.src = cur || ('img/' + id + '.webp');

    var slots = ed.querySelector('.ed-slots');
    var html = '<div class="slot' + (cur ? '' : ' on') + '" data-k="def"><img src="img/' + id + '.webp" alt=""><span>原图</span></div>';
    o.v.forEach(function (u, i) {
      html += '<div class="slot' + (i === (o.i || 0) ? ' on' : '') + '" data-k="' + i + '"><img src="' + esc(u) + '" alt="">' +
        '<b class="x" data-x="' + i + '">✕</b><span>' + (i === 0 ? '我的图 1' : '我的图 ' + (i + 1)) + '</span></div>';
    });
    if (o.v.length < MAXC) html += '<div class="slot add" data-k="add"><span class="plus">+</span></div>';
    slots.innerHTML = html;

    slots.onclick = function (e) {
      var x = e.target.closest('.x');
      if (x) {
        e.stopPropagation();
        removeAt(+x.dataset.x);
        return;
      }
      var s = e.target.closest('.slot');
      if (!s) return;
      var k = s.dataset.k;
      if (k === 'add') { edInput.click(); return; }
      var ob = OVR[id] || { v: [], i: 0 };
      ob.i = (k === 'def') ? -1 : +k;   // -1 表示用原图
      if (k === 'def') { ob.i = -1; }
      if (!ob.v.length) ob.i = 0;
      OVR[id] = ob;
      persist(id);
      syncCard(id);
      renderEditor();
    };
  }

  function syncCard(id, idx) {
    var i = typeof idx === 'number' ? idx : edIndex;
    var card = grid.querySelector('.card[data-i="' + i + '"]');
    if (card) {
      var img = card.querySelector('.front img');
      if (img) img.src = imgSrc(id);
      var o = OVR[id];
      card.classList.toggle('edited', !!(o && o.v && o.v.length));
    }
  }

  function fromFile(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () { shrink(fr.result); };
    fr.readAsDataURL(file);
  }

  function shrink(dataURL, done, idx) {
    var im = new Image();
    im.onload = function () {
      var s = Math.min(im.width, im.height);
      var c = document.createElement('canvas');
      c.width = c.height = 300;
      var ctx = c.getContext('2d');
      ctx.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, 300, 300);
      var out = '';
      try { out = c.toDataURL('image/webp', .8); } catch (e) { out = ''; }
      if (!out || out.indexOf('data:image/webp') < 0) out = c.toDataURL('image/jpeg', .82);
      addVariant(out, idx);
      if (done) done();
    };
    im.onerror = function () { toast('这张图打不开，换个格式试试'); if (done) done(); };
    im.src = dataURL;
  }

  function addVariant(url, idx) {
    var i = typeof idx === 'number' ? idx : edIndex;
    var w = WORDS[i];
    var id = w[1];
    var o = OVR[id] || { v: [], i: 0 };
    if (o.v.length >= MAXC) {
      o.v[o.i || 0] = url;
      persist(id); syncCard(id, i);
      if (ed && !ed.hidden) renderEditor();
      toast('已满 3 张，替换了当前这张');
      return;
    }
    o.v.push(url);
    o.i = o.v.length - 1;
    OVR[id] = o;
    persist(id); syncCard(id, i);
    if (ed && !ed.hidden) renderEditor();
  }

  function removeAt(i) {
    var w = WORDS[edIndex];
    var id = w[1];
    var o = OVR[id];
    if (!o) return;
    o.v.splice(i, 1);
    if (o.i >= o.v.length) o.i = o.v.length - 1;
    if (o.i < 0) o.i = 0;
    persist(id); syncCard(id); renderEditor();
    if (state.topic === 'mine' && !o.v.length) refresh(false);
  }

  function removeActive() {
    var w = WORDS[edIndex];
    var o = OVR[w[1]];
    if (!o || !o.v.length) { toast('这已经是原图了'); return; }
    removeAt(o.i || 0);
  }

  function exportBackup() {
    var n = Object.keys(OVR).length;
    if (!n) { toast('还没有换过图'); return; }
    var blob = new Blob([JSON.stringify(OVR)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '词罐-换图备份.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    toast('已导出 ' + n + ' 个词的换图记录');
  }

  function importBackup() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = function () {
      var f = inp.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var data = JSON.parse(fr.result);
          var n = 0;
          Object.keys(data).forEach(function (k) {
            if (data[k] && data[k].v) { OVR[k] = data[k]; persist(k); n++; }
          });
          edInput.value = '';
          refresh(false);
          closeEditor();
          toast('已导入 ' + n + ' 个词的换图记录');
        } catch (e) { toast('文件格式不对'); }
      };
      fr.readAsText(f);
    };
    inp.click();
  }

  var toastTimer = null;
  function toast(msg, actLabel, cb) {
    var t = document.getElementById('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      document.body.appendChild(t);
    }
    t.innerHTML = '<span class="tx">' + esc(msg) + '</span>';
    t.classList.toggle('hasact', !!actLabel);
    if (actLabel) {
      var b = document.createElement('b');
      b.className = 'tact';
      b.textContent = actLabel;
      b.onclick = function () {
        t.classList.remove('on');
        clearTimeout(toastTimer);
        if (cb) cb();
      };
      t.appendChild(b);
    }
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, actLabel ? 3600 : 2200);
  }

  /* ---------- 已掌握：一键移出图鉴 ---------- */
  function toggleMastered(index, card) {
    var w = WORDS[index];
    var id = w[1];
    var mark = !MASTERED[id];
    if (mark) MASTERED[id] = 1; else delete MASTERED[id];
    saveMastered();
    updateCount();

    if (card) {
      card.classList.add('gone');
      setTimeout(function () { if (card.parentNode) card.parentNode.removeChild(card); }, 300);
    }
    totalInView = Math.max(0, totalInView - 1);
    renderCount();

    if (mark) {
      toast(w[0] + ' 已收进「已掌握」', '撤销', function () {
        delete MASTERED[id];
        saveMastered();
        updateCount();
        refresh(false);
      });
    } else {
      toast(w[0] + ' 已放回图鉴', '撤销', function () {
        MASTERED[id] = 1;
        saveMastered();
        updateCount();
        refresh(false);
      });
    }

    if (!totalInView) {
      setTimeout(function () { refresh(false); }, 320);
    }
  }

  /* 载入更多 */
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) more();
    }, { rootMargin: '900px 0px' }).observe(sentinel);
  } else {
    window.addEventListener('scroll', function () {
      if (window.innerHeight + window.scrollY > document.body.scrollHeight - 1200) more();
    }, { passive: true });
  }

  /* 搜索 */
  var timer;
  search.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      state.q = search.value;
      refresh(false);
    }, 140);
  });

  search.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { search.value = ''; state.q = ''; refresh(false); }
  });

  /* ---------- 启动 ---------- */
  OVR = loadAll();
  MASTERED = loadMastered();
  buildChips();
  buildLvChips();
  refresh(false);
  updateCount();
})();
