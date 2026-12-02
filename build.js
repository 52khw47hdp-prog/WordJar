/* 词罐 · 输出造句：单词墙 + AI 批改，两句正确点亮一个词 */
(function () {
  'use strict';

  var DECK = window.WD_DECK || { cards: [] };
  var PAGE = 140;

  /* ---------- 把牌组去重成 7000 个词 ---------- */
  var MAP = {}, WORDS = [];
  DECK.cards.forEach(function (c) {
    var w = (c.w || '').trim();
    if (!w) return;
    var k = w.toLowerCase();
    if (MAP[k]) return;
    var o = { k: k, w: w, ord: WORDS.length, ipa: c.ipa || '', pos: c.pos || '', zh: c.zh || '', exh: c.exh || '', ex: c.ex || '' };
    MAP[k] = o;
    WORDS.push(o);
  });

  /* ---------- 本地记录 ---------- */
  var DB_K = 'wd.build.v1';
  var API_K = 'wd.build.api.v1';

  function loadDB() {
    try {
      var o = JSON.parse(localStorage.getItem(DB_K) || '{}');
      if (!o.words) o.words = {};
      o.total = WORDS.length;
      return o;
    } catch (e) { return { words: {}, total: WORDS.length }; }
  }
  /* 存不下就返回 false，绝不吞掉异常（2026-12-02 · t12）
     wd.build.v1 是全站唯一可能撑爆浏览器配额的键：7000 词各两句 + 12 条批改
     历史时这个键能到 13 MB 左右，而浏览器一般只给 5 MB —— 所以「存不下」
     不是理论情况，是用户真的会撞上的路径。
     原先 `catch (e) { }` 把 QuotaExceededError 吃掉，DB 仍在内存里，界面照常
     显示「已点亮」，用户刷新页面才发现造句全没了。现在改成返回成败，由调用方
     回滚内存里的这条记录并给用户可见提示：宁可当场说没存下，也不能假装成功。 */
  function saveDB() {
    try { localStorage.setItem(DB_K, JSON.stringify(DB)); return true; }
    catch (e) { return false; }
  }
  /* 单条记录的回滚快照。只浅拷贝数组本身：tries 里的对象从不就地修改。 */
  function snapRec(r) { return { ok: r.ok.slice(), tries: r.tries.slice(), lit: r.lit }; }
  function backRec(r, s) { r.ok = s.ok; r.tries = s.tries; r.lit = s.lit; }

  /* 存不下时的统一提示：说清「这一句没存下」、之前的数据还在、能做什么。
     不写「保存失败」这种不知道后果也不敢动手的措辞。
     提示里指向的「进度备份」是学习页真实存在的导出功能（study.html #bk），
     不是编出来的入口。 */
  var SAVE_FULL = '<div class="w-feedback no">这句没存下来：浏览器给这个页面的本地存储已经满了（一般只有 5 MB 左右）。' +
    '<span class="fix">这一句没有保存，之前存下的记录没有被改动。可以先到学习页的「进度备份」把现有记录导出一份带走，再清理这台设备的浏览器存储腾出空间。</span></div>';

  function rec(k) {
    if (!DB.words[k]) DB.words[k] = { ok: [], tries: [], lit: false };
    if (!DB.words[k].ok) DB.words[k].ok = [];
    if (!DB.words[k].tries) DB.words[k].tries = [];
    return DB.words[k];
  }
  function loadCfg() {
    try {
      var o = JSON.parse(localStorage.getItem(API_K) || '{}');
      return { base: o.base || '', key: o.key || '', model: o.model || '', mode: o.mode || 'direct' };
    } catch (e) { return { base: '', key: '', model: '', mode: 'direct' }; }
  }
  function saveCfg(c) { try { localStorage.setItem(API_K, JSON.stringify(c)); } catch (e) { } }

  /* ---------- API KEY 掩码（N4 · 2026-12-02） ----------
     为什么不在输入框里回填真 key：现在是纯静态站、没有第三方脚本，读不走；
     但将来一旦接入任何统计/广告 SDK，一行 document.getElementById('apKey').value
     就能把用户的付费 KEY 拿走。所以 DOM 里只放掩码，真 key 只留在 localStorage。
     真 key 的唯一消费点仍是 callAI()（本文件 headers.Authorization），未改动。 */
  function maskKey(k) {
    k = String(k == null ? '' : k);
    if (!k) return '';
    if (k.length <= 4) return '••••';
    return '••••' + k.slice(-4);
  }

  var DB = loadDB();

  /* ---------- 页面元素 ---------- */
  var el = {
    wall: document.getElementById('wall'),
    pager: document.getElementById('pager'),
    q: document.getElementById('q'),
    letters: document.getElementById('letters'),
    title: document.getElementById('wtitle'),
    count: document.getElementById('wcount'),
    litCount: document.getElementById('lit-count'),
    litTotal: document.getElementById('lit-total'),
    litPct: document.getElementById('lit-pct'),
    litFill: document.getElementById('lit-fill'),
    mask: document.getElementById('mask'),
    sheet: document.getElementById('sheetBody'),
    sheetX: document.getElementById('sheetX'),
    apiBtn: document.getElementById('apiBtn')
  };

  var state = { q: '', letter: 'all', status: 'all', page: 0, order: 'az' };
try { var so = localStorage.getItem('wd.build.order'); if (so === 'deck' || so === 'az') state.order = so; } catch (e) { }

  /* 转义与富文本清洗统一放在 safe.js，四页共用一份实现（2026-12-02 · 富文本安全 t7）
     这份本来是全站最完整的一份（五种字符一趟替换、含单引号），现在被提成共享实现，
     成为 study.js / build.js / app.js 三处的统一标准。
     兜底同 study.js：safe.js 缺失时退化为全转义，宁可显示裸标签也不放可执行 HTML。 */
  var esc = (typeof window !== 'undefined' && window.WDesc) || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  /* exh / blank 是带 <span class="tw"> <span class="blank"> 的富文本 */
  var safeHTML = (typeof window !== 'undefined' && window.WDsafe) || esc;

  function litNum() {
    var n = 0;
    for (var k in DB.words) if (DB.words[k] && DB.words[k].lit) n++;
    return n;
  }

  function paintTop() {
    var n = litNum(), tot = WORDS.length || 1, p = n / tot * 100;
    if (el.litCount) el.litCount.textContent = String(n);
    if (el.litTotal) el.litTotal.textContent = String(WORDS.length);
    if (el.litPct) el.litPct.textContent = (n ? (p >= 10 ? p.toFixed(0) : p.toFixed(1)) : '0') + '%';
    if (el.litFill) el.litFill.style.width = (n && p < 0.6 ? 0.6 : p) + '%';
  }

  /* ---------- 首字母 ---------- */
  function buildLetters() {
    var counts = {}, keys = [];
    WORDS.forEach(function (o) {
      var ch = o.k.charAt(0).toUpperCase();
      if (ch < 'A' || ch > 'Z') ch = '#';
      if (!counts[ch]) { counts[ch] = 0; keys.push(ch); }
      counts[ch]++;
    });
    keys.sort(function (a, b) { return a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b); });
    var html = '<button class="chip on" data-l="all">全部</button>';
    keys.forEach(function (ch) {
      html += '<button class="chip" data-l="' + ch + '">' + ch + '</button>';
    });
    el.letters.innerHTML = html;
    el.letters.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      state.letter = b.dataset.l;
      state.page = 0;
      Array.prototype.forEach.call(el.letters.children, function (c) { c.classList.toggle('on', c === b); });
      render();
    });
  }

  /* ---------- 过滤 ---------- */
  function filtered() {
    var q = state.q.toLowerCase();
    var list = WORDS.filter(function (o) {
      if (state.letter !== 'all') {
        var ch = o.k.charAt(0).toUpperCase();
        if ((ch < 'A' || ch > 'Z') && ch !== '#' ) ch = '#';
        if (ch !== state.letter) return false;
      }
      var r = DB.words[o.k];
      var lit = !!(r && r.lit);
      if (state.status === 'on' && !lit) return false;
      if (state.status === 'off' && lit) return false;
      if (!q) return true;
      return o.k.indexOf(q) >= 0 || (o.zh || '').toLowerCase().indexOf(q) >= 0;
    });
    if (state.order === 'deck') list.sort(function (a, b) { return a.ord - b.ord; });
    else list.sort(function (a, b) { return a.k.localeCompare(b.k, 'en'); });
    return list;
  }

  function tileHTML(o) {
    var r = DB.words[o.k];
    var n = r && r.ok ? r.ok.length : 0;
    var lit = !!(r && r.lit);
    var badge = lit ? '2/2' : (n ? n + '/2' : '');
    return '<button class="tile' + (lit ? ' lit' : '') + '" data-k="' + esc(o.k) + '">' +
      (badge ? '<span class="badge">' + badge + '</span>' : '') +
      '<span class="tw">' + esc(o.w) + '</span>' +
      '<span class="sub">' + esc((o.pos || '').slice(0, 10)) + '</span>' +
      '</button>';
  }

  function render() {
    var list = filtered(), pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (state.page >= pages) state.page = pages - 1;
    var start = state.page * PAGE, slice = list.slice(start, start + PAGE);

    el.wall.innerHTML = slice.map(tileHTML).join('');
    el.count.textContent = list.length + ' 个词';
    el.title.textContent = state.status === 'on' ? '已点亮的词' : state.status === 'off' ? '还没点亮的词' : '单词墙';

    var html = '<button id="prev"' + (state.page === 0 ? ' disabled' : '') + '>上一页</button>' +
      '<span class="pnum">第 ' + (state.page + 1) + ' / ' + pages + ' 页</span>' +
      '<button id="next"' + (state.page >= pages - 1 ? ' disabled' : '') + '>下一页</button>';
    el.pager.innerHTML = html;
    document.getElementById('prev').onclick = function () { if (state.page > 0) { state.page--; render(); scrollTop(); } };
    document.getElementById('next').onclick = function () { if (state.page < pages - 1) { state.page++; render(); scrollTop(); } };

    paintTop();
  }

  function scrollTop() { window.scrollTo({ top: 0, behavior: 'smooth' }); }

  /* ---------- 弹层 ---------- */
  function openSheet(html) {
    el.sheet.innerHTML = html;
    el.mask.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSheet() {
    el.mask.hidden = true;
    document.body.style.overflow = '';
  }
  el.sheetX.onclick = closeSheet;
  el.mask.addEventListener('click', function (e) { if (e.target === el.mask) closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el.mask.hidden) closeSheet(); });

  /* ---------- 造句 ---------- */
  /* exh 带 <span class="tw"> 高亮，走白名单清洗；ex 是纯文本，走 esc。
     旧写法 o.exh || esc(o.ex) 把两个不同性质的字段混在一个表达式里，容易漏。 */
  function exHTML(o) { return o.exh ? safeHTML(o.exh) : esc(o.ex); }

  function openWord(k) {
    var o = MAP[k];
    if (!o) return;
    var r = rec(k);
    var lit = r.lit;
    var ok = r.ok.length;

    var history = '';
    if (r.ok.length) {
      history += '<div class="w-history"><h4>已通过的句子</h4>' +
        r.ok.map(function (s, i) { return '<div class="h-item pass">' + (i + 1) + '. ' + esc(s) + '</div>'; }).join('') + '</div>';
    }
    var fails = r.tries.filter(function (t) { return !t.ok; }).slice(-2);
    if (fails.length) {
      history += '<div class="w-history"><h4>最近的批改</h4>' +
        fails.map(function (t) { return '<div class="h-item">✕ ' + esc(t.s) + '<br>' + esc(t.why || '') + '</div>'; }).join('') + '</div>';
    }

    openSheet(
      '<p class="w-word">' + esc(o.w) + '</p>' +
      '<div class="w-meta">' +
        (o.ipa ? '<span class="w-ipa">' + esc(o.ipa) + '</span>' : '') +
        (o.pos ? '<span class="w-pos">' + esc(o.pos) + '</span>' : '') +
      '</div>' +
      (exHTML(o) ? '<div class="w-ex">' + exHTML(o) + '</div>' : '') +
      (o.zh ? '<p class="w-zh">例句意思：' + esc(o.zh) + '</p>' : '') +
      (lit ? '<div class="lit-banner">这个词已经点亮 ✓ 想再写一句也可以，仍会让 AI 帮你看看。</div>' : '') +
      '<p class="w-count">已通过 <b id="wok">' + ok + '</b> / 2 句 ' + (lit ? '· 已点亮' : '· 两句都正确就点亮') + '</p>' +
      '<textarea class="w-input" id="wsent" placeholder="用 ' + esc(o.w) + ' 写一个完整、自然的英文句子…"></textarea>' +
      '<div class="w-actions">' +
        '<button class="btn-main" id="wgo">让 AI 检查</button>' +
        '<a class="btn-ghost" href="javascript:;" id="wapi">绑定 API</a>' +
        '<span class="w-note" id="wnote"></span>' +
      '</div>' +
      '<div id="wfb"></div>' + history
    );

    var ta = document.getElementById('wsent');
    var fb = document.getElementById('wfb');
    var note = document.getElementById('wnote');
    ta.focus();

    document.getElementById('wapi').onclick = function () { openApi(true, k); };
    document.getElementById('wgo').onclick = function () { submit(k, ta, fb, note); };
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(k, ta, fb, note); }
    });
  }

  function submit(k, ta, fb, note) {
    var o = MAP[k], r = rec(k);
    var s = (ta.value || '').trim().replace(/\s+/g, ' ');
    if (!s) { note.textContent = '先写一句英文'; return; }
    if (s.split(/\s+/).length < 3) { note.textContent = '句子太短了，至少写 3 个词'; return; }

    var cfg = loadCfg();
    if (!cfg.key || !cfg.base || !cfg.model) {
      note.textContent = '还没绑定 API KEY';
      openApi(true, k);
      return;
    }

    var btn = document.getElementById('wgo');
    btn.disabled = true; btn.textContent = 'AI 正在看…';
    note.textContent = '';
    fb.innerHTML = '';

    judge(cfg, o, s).then(function (res) {
      btn.disabled = false; btn.textContent = '让 AI 检查';
      if (!res.ok) {
        var failHTML = '<div class="w-feedback no">' + esc(res.why || '这句还不太对，再改改。') +
          (res.fix ? '<span class="fix">可以这样写：' + esc(res.fix) + '</span>' : '') + '</div>';
        var sFail = snapRec(r);
        r.tries.push({ s: s, ok: false, why: res.why || '', at: Date.now() });
        r.tries = r.tries.slice(-12);
        /* 存不下就把这次批改记录退回内存里的旧状态，并明确告诉用户没存下。
           批改结论照旧给用户看（那是这次请求的结果），只在后面追加存储提示。 */
        if (!saveDB()) { backRec(r, sFail); fb.innerHTML = failHTML + SAVE_FULL; }
        else fb.innerHTML = failHTML;
        return;
      }
      var dup = r.ok.some(function (x) { return norm(x) === norm(s); });
      if (dup) {
        fb.innerHTML = '<div class="w-feedback no">这句和之前通过的句子一样，换一个新的句子再试。</div>';
        return;
      }
      var sOk = snapRec(r);
      r.ok.push(s);
      r.tries.push({ s: s, ok: true, why: res.why || '', at: Date.now() });
      r.tries = r.tries.slice(-12);
      if (r.ok.length >= 2) r.lit = true;
      /* 关键闸门：存不下就必须把 ok/tries/lit 一起退回，界面不能显示「已通过」
         而磁盘上没有。回滚后走下面的提示分支，单词墙、计数、徽标都不会被改成
         「成功了」的样子 —— 用户看到的和刷新后看到的一致。 */
      if (!saveDB()) {
        backRec(r, sOk);
        fb.innerHTML = SAVE_FULL;
        return;
      }
      var now = document.getElementById('wok');
      if (now) now.textContent = String(r.ok.length);
      ta.value = '';
      if (r.lit) {
        fb.innerHTML = '<div class="w-feedback ok">第 2 句也对了，<b>' + esc(o.w) + '</b> 点亮 ✓</div>' +
          '<div class="lit-banner">这个词已经点亮，去单词墙看看变成橙色的样子。</div>';
      } else {
        fb.innerHTML = '<div class="w-feedback ok">第 1 句通过 ✓ 再用 ' + esc(o.w) + ' 写一个不一样的句子，就能点亮。</div>';
      }
      var tile = document.querySelector('.tile[data-k="' + cssq(k) + '"]');
      if (tile) {
        tile.classList.toggle('lit', !!r.lit);
        var b = tile.querySelector('.badge');
        if (!b) { b = document.createElement('span'); b.className = 'badge'; tile.insertBefore(b, tile.firstChild); }
        b.textContent = r.lit ? '2/2' : r.ok.length + '/2';
      }
      paintTop();
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = '让 AI 检查';
      var msg = e && e.message ? e.message : '请求失败';
      if (e && e.needKey) { openApi(true, k); return; }
      fb.innerHTML = '<div class="w-feedback no">' + esc(msg) + '<span class="fix">' + (e && e.hint ? esc(e.hint) : '') + '</span></div>';
    });
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5 ]+/g, '').replace(/\s+/g, ' ').trim(); }
  function cssq(s) { return String(s).replace(/"/g, '\\"'); }

  /* ---------- AI 批改 ---------- */
  function judge(cfg, o, sentence) {
    var sys = '你是一位严格但友善的英语老师，正在批改中国学生用指定单词造的句子。\n' +
      '目标单词：' + o.w + '\n' +
      (o.pos ? '词性：' + o.pos + '\n' : '') +
      '判定标准：\n' +
      '1. 句子语法正确、表达自然、意思完整；\n' +
      '2. 确实用到了目标单词（允许正常的时态、单复数、比较级等变形），词义和词性要对；\n' +
      '3. 不能只是照抄上面的例句，也不能只写单词本身；\n' +
      '4. 句子至少 3 个词。\n' +
      '只输出一个 JSON 对象，不要任何多余文字：\n' +
      '{"ok": true 或 false, "why": "中文，一句话说明对在哪或错在哪（错误要具体到语法、搭配或词义）", "fix": "如果错误，给出一句正确的地道改写；如果正确，填空字符串"}';

    var messages = [
      { role: 'system', content: sys },
      { role: 'user', content: '学生写的句子：' + sentence }
    ];

    return callAI(cfg, messages).then(function (text) {
      var j = extractJSON(text);
      if (!j) return { ok: false, why: 'AI 返回的内容没法解析，原样给你：' + text.slice(0, 120), fix: '' };
      return { ok: !!j.ok, why: String(j.why || ''), fix: String(j.fix || '') };
    });
  }

  function extractJSON(t) {
    if (!t) return null;
    try { return JSON.parse(t); } catch (e) { }
    var m = t.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

  function callAI(cfg, messages) {
    var base = (cfg.base || '').trim().replace(/\/+$/, '');
    /* 生产只走直连。'proxy' 是开发者本机的调试通道（启动造句代理.bat），
       这里不留任何本机端口字面量；要调试请自行把它改成本机地址。 */
    var url = base + '/chat/completions';
    var body = { model: cfg.model, messages: messages, temperature: 0.2, max_tokens: 320 };
    var headers = { 'Content-Type': 'application/json' };
    headers.Authorization = 'Bearer ' + cfg.key;

    return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (res) {
        return res.text().then(function (txt) {
          if (!res.ok) {
            var e = new Error('接口返回 ' + res.status + '：' + txt.slice(0, 160));
            e.hint = res.status === 401 ? 'API KEY 不对或没有权限，点右上角齿轮检查。' : '';
            throw e;
          }
          var j;
          try { j = JSON.parse(txt); } catch (err) { throw new Error('接口返回的不是 JSON：' + txt.slice(0, 120)); }
          var c = j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
          if (Array.isArray(c)) c = c.map(function (x) { return x.text || ''; }).join('');
          if (!c) throw new Error('接口没有返回内容，检查模型名或额度。');
          return c;
        });
      })
      .catch(function (e) {
        if (e.message && /Failed to fetch|Load failed|NetworkError/i.test(e.message)) {
          var err = new Error('浏览器没能连上 AI 接口（多半是跨域被拦或网络不通）。');
          err.hint = '检查 Base URL 是否填对（要带 /v1 这类根路径）；如果服务商不允许网页直接调用，换一个支持浏览器直连的接口。';
          throw err;
        }
        throw e;
      });
  }

  /* ---------- API 设置 ---------- */
  var PRESETS = {
    deepseek: { base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    openai: { base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    siliconflow: { base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
    moonshot: { base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
    doubao: { base: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-lite-260915', ph: 'doubao-seed-2-1-lite-260915' },
    custom: { base: '', model: '' }
  };

  function openApi(needWord) {
    var cfg = loadCfg();
    var pkey = 'custom';
    for (var k in PRESETS) if (PRESETS[k].base && cfg.base === PRESETS[k].base) pkey = k;

    openSheet(
      '<p class="api-title">绑定你自己的 AI</p>' +
      '<p class="api-sub">填一个支持 OpenAI 格式的接口（DeepSeek、OpenAI、硅基流动、月之暗面、豆包/火山方舟等都可以）。KEY 只存在这台电脑的浏览器里，不会上传到任何服务器。</p>' +
      '<div class="field"><label>服务商</label><select id="apSel">' +
        '<option value="deepseek">DeepSeek</option>' +
        '<option value="openai">OpenAI</option>' +
        '<option value="siliconflow">硅基流动 SiliconFlow</option>' +
        '<option value="moonshot">月之暗面 Moonshot</option>' +
        '<option value="doubao">豆包 · 火山方舟</option>' +
        '<option value="custom">自定义</option>' +
      '</select></div>' +
      '<div class="provider-row">' +
        '<div class="field"><label>Base URL</label><input id="apBase" placeholder="https://api.deepseek.com/v1" value="' + esc(cfg.base) + '"><div class="fh">填到接口根路径（/v1、/api/v3），不要带 /chat/completions</div></div>' +
        '<div class="field"><label>模型</label><input id="apModel" placeholder="deepseek-chat" value="' + esc(cfg.model) + '"><div class="fh" id="apModelHint">填接口里的模型名</div></div>' +
      '</div>' +
      '<div class="field"><label>API KEY</label><input id="apKey" type="password" placeholder="' +
        esc(cfg.key ? maskKey(cfg.key) : 'sk-...') + '" value="" autocomplete="off">' +
        '<div class="fh" id="apKeyHint">' +
          (cfg.key
            ? '已保存在本机（' + esc(maskKey(cfg.key)) + '）。这一栏留空就沿用已存的 KEY；要换就直接填新的。'
            : '只保存在本机 localStorage；公用电脑上别存。') +
        '</div></div>' +
      /* 请求方式已经没有可选项（生产只走浏览器直连），所以这里不再放 <label>——
         一个不关联任何控件的 label 会让读屏器念一个点不动的字段名。
         改用与 .field label 同款字重的普通文字，视觉与改动前一致。 */
      '<div class="field"><div style="font-size:11.5px;letter-spacing:.06em;color:var(--bd-faint);margin-bottom:6px">请求方式</div>' +
        '<div class="fh" style="margin-top:0">浏览器直接请求上面的接口。如果报「跨域被拦 / Failed to fetch」，' +
        '多半是这个接口不允许网页直接调用——换一个支持浏览器直连的服务商（DeepSeek、硅基流动等都可以）。</div></div>' +
      '<div class="api-actions"><button class="btn-main" id="apSave">保存设置</button>' +
        '<button class="btn-ghost" id="apTest">测试连接</button>' +
        '<span class="api-msg" id="apMsg"></span></div>'
    );

    var sel = document.getElementById('apSel');
    sel.value = pkey;
    modelHint();

    sel.onchange = function () {
      var p = PRESETS[sel.value];
      if (!p) return;
      document.getElementById('apBase').value = p.base;
      var mi = document.getElementById('apModel');
      mi.value = p.model;
      mi.placeholder = p.ph || (sel.value === 'custom' ? '填模型名' : 'deepseek-chat');
      modelHint();
    };

    function modelHint() {
      var h = document.getElementById('apModelHint');
      if (!h) return;
      var mi = document.getElementById('apModel');
      if (mi && !mi.value) mi.placeholder = (PRESETS[sel.value] && PRESETS[sel.value].ph) || 'deepseek-chat';
      h.textContent = sel.value === 'doubao'
        ? '用预置接入点直接填 Model ID（如 doubao-seed-2-1-lite-260915），不需要 ep；只有自建接入点才填 ep- 开头'
        : '填接口里的模型名，例如 deepseek-chat、gpt-4o-mini';
    }

    /* 输入框默认是空的（只带掩码 placeholder）。用户没动它就是「沿用已存的 KEY」，
       动过就是「换成新的」。这样 DOM 里不会出现完整 key。 */
    function readKeyInput() {
      var inp = document.getElementById('apKey');
      var typed = inp ? String(inp.value || '').trim() : '';
      if (typed) return typed;                     /* 用户重填了 → 用新的 */
      var old = loadCfg().key;                     /* 没填 → 沿用已存 */
      return old || '';
    }

    document.getElementById('apSave').onclick = function () {
      var base = document.getElementById('apBase').value.trim();
      var key = readKeyInput();
      var model = document.getElementById('apModel').value.trim();
      if (!base || !key || !model) { showApiMsg('三项都要填', 'bad'); return; }
      saveCfg({ base: base, key: key, model: model, mode: 'direct' });
      showApiMsg('已保存', 'good');
      /* 保存后立刻把提示与 placeholder 换成新掩码，并把输入框清空——
         这样面板在任何时刻都不含完整 key（连刚敲进去的那份也一并清掉）。 */
      var ki = document.getElementById('apKey');
      var kh = document.getElementById('apKeyHint');
      if (ki) { ki.value = ''; ki.placeholder = maskKey(key); }
      if (kh) kh.textContent = '已保存在本机（' + maskKey(key) + '）。这一栏留空就沿用已存的 KEY；要换就直接填新的。';
      setTimeout(function () {
        closeSheet();
        if (needWord) openWord(needWord);
      }, 500);
    };

    document.getElementById('apTest').onclick = function () {
      var base = document.getElementById('apBase').value.trim();
      var key = readKeyInput();
      var model = document.getElementById('apModel').value.trim();
      if (!base || !key || !model) { showApiMsg('三项都要填', 'bad'); return; }
      showApiMsg('正在测试…', '');
      callAI({ base: base, key: key, model: model, mode: 'direct' }, [
        { role: 'system', content: '只回复两个字：可用' },
        { role: 'user', content: '测试' }
      ]).then(function (t) {
        showApiMsg('连接成功：' + String(t).slice(0, 40), 'good');
      }).catch(function (e) {
        showApiMsg(e.message, 'bad');
      });
    };

    function showApiMsg(t, cls) {
      var m = document.getElementById('apMsg');
      m.textContent = t;
      m.className = 'api-msg ' + (cls || '');
    }
  }

  /* ---------- 事件 ---------- */
  el.q.addEventListener('input', function () {
    state.q = el.q.value.trim();
    state.page = 0;
    render();
  });

  Array.prototype.forEach.call(document.querySelectorAll('.fbtn'), function (b) {
    b.onclick = function () {
      state.status = b.dataset.state;
      state.page = 0;
      Array.prototype.forEach.call(document.querySelectorAll('.fbtn'), function (x) { x.classList.toggle('on', x === b); });
      render();
    };
  });

  el.wall.addEventListener('click', function (e) {
    var b = e.target.closest('.tile');
    if (b) openWord(b.dataset.k);
  });

  el.apiBtn.onclick = function () { openApi(false); };

  var orderSel = document.getElementById('order');
  if (orderSel) {
    orderSel.value = state.order;
    orderSel.onchange = function () {
      state.order = orderSel.value === 'deck' ? 'deck' : 'az';
      state.page = 0;
      try { localStorage.setItem('wd.build.order', state.order); } catch (e) { }
      render();
    };
  }

  buildLetters();
  render();
})();
