/* 词罐 · 学习页（内置 Anki 风格记忆调度，数据存本机） */
(function () {
  var Q = new URLSearchParams(location.search);
  var KEY = Q.get('deck') === 'oral' ? 'oral' : 'words';

  var LS = (function () {
    try { localStorage.setItem('wd.t', '1'); localStorage.removeItem('wd.t'); return localStorage; } catch (e) { return null; }
  })();

  /* 单词牌组换成了新的「单词.apkg」（14706 张），旧单词记录只清这一次 */
  if (KEY === 'words' && LS && !LS.getItem('wd.migr.words.14706')) {
    try {
      LS.removeItem('wd.srs.words');
      LS.removeItem('wd.day.words');
      LS.removeItem('wd.stat.words');
      LS.setItem('wd.migr.words.14706', '1');
    } catch (e) { }
  }

  /* 口语牌组已换成「英语口语大全」，旧的 2829 条记录只清这一次（不影响单词） */
  if (KEY === 'oral' && LS && !LS.getItem('wd.migr.oral.9004')) {
    try {
      LS.removeItem('wd.srs.oral');
      LS.removeItem('wd.day.oral');
      LS.removeItem('wd.limit.oral');
      LS.removeItem('wd.stat.oral');
      LS.setItem('wd.migr.oral.9004', '1');
    } catch (e) { }
  }

  var SRS_K = 'wd.srs.' + KEY;
  var DAY_K = 'wd.day.' + KEY;
  var LIM_K = 'wd.limit.' + KEY;
  var STAT_K = 'wd.stat.' + KEY;
  /* 难度迁移的独立标志位（只跑一次，不影响上面任何旧键）
     命名带版本号：边界条件补过两次（D>9 → 7.2；越界/脏值一律兜 7.2），
     换版本号是为了让已经打过旧标记的用户能再跑一次新规则。
     damp → damp2：补上「D 落在 [1,10] 之外但 isFinite 为真」的洞。 */
  var DMIG_K = 'wd.migr.damp2.' + KEY;

  var deck = null, cards = [], S = {}, queue = [], qi = -1, cur = null, revealed = false;
  /* 本轮已真正走完的卡（按 cards 下标记，学习阶段的卡会插回队列，
     不能只靠队列长度算剩余） */
  var done = {};
  var limit = 20, day = { date: '', newDone: 0 };

  var el = {
    dname: document.getElementById('dname'),
    dsub: document.getElementById('dsub'),
    fill: document.getElementById('fill'),
    done: document.getElementById('done'),
    goal: document.getElementById('goal'),
    due: document.getElementById('due'),
    card: document.getElementById('card'),
    front: document.getElementById('front'),
    back: document.getElementById('back'),
    show: document.getElementById('show'),
    grades: document.getElementById('grades'),
    snd: document.getElementById('snd'),
    rp: document.getElementById('rp'),
    limit: document.getElementById('limit'),
    endbox: document.getElementById('endbox'),
    endmsg: document.getElementById('endmsg'),
    bk: document.getElementById('bk'),
    bkwrap: document.getElementById('bkwrap'),
    bkbody: document.getElementById('bkbody'),
    bkacts: document.getElementById('bkacts')
  };

  /* ---------- 小工具 ---------- */
  function load(k, def) {
    if (!LS) return def;
    try { var v = LS.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
  }
  function save(k, v) {
    if (!LS) return;
    try { LS.setItem(k, JSON.stringify(v)); } catch (e) { }
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  /* 转义与富文本清洗统一放在 safe.js，四页共用一份实现（2026-12-02 · 富文本安全 t7）
     以前这里自己写了一份 esc()，只转 & < > "，漏单引号，且和 build.js / app.js 两份不一致。
     现在只用 safe.js 的 window.WDesc / window.WDsafe，本文件不再保留第二份实现。
     兜底：万一 safe.js 没加载（文件缺失/缓存），退化成「全部转义」——
     界面上会看到裸标签，但绝不会放出可执行的 HTML，是往安全一侧倒。 */
  var esc = (typeof window !== 'undefined' && window.WDesc) || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  /* 富文本字段专用：白名单清洗后仍返回 HTML 串，可直接拼进 innerHTML。
     数据里 explain/scene/similar/reply/words/dia/gram/exh/blank 本来就带 <b> <span class="tw"> 这类标记，
     不能整体转义（那样卡片会显示成一堆标签）。 */
  var safeHTML = (typeof window !== 'undefined' && window.WDsafe) || esc;
  if (typeof window !== 'undefined' && !window.WDsafe && window.console) {
    console.warn('[词罐] safe.js 未加载，富文本字段已退化为纯文本显示。');
  }

  function fmtGap(ms) {
    var m = Math.round(ms / 60000);
    if (m < 60) return m + ' 分钟';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' 小时';
    return Math.round(h / 24) + ' 天';
  }

  /* ---------- 一次性难度迁移 ----------
     旧公式缺 (10-D)/9 线性阻尼，D 会一路加上去顶到 10；而均值回归权重
     w[7]=0.0046，(1-w[7])=0.9954 几乎不回拉，公式修好也回不来。
     所以把存量里被顶坏的 D（>9）重置为学习阶段默认的 7.2。
     同时补第二个洞：D 落在 [1,10] 之外但 isFinite 为真（0 / '' / null / false /
     负数）的一律兜 7.2——有效区间与 clampD 对齐。
     用独立标志位 wd.migr.damp2.<deck> 保证只跑一次；只改 D，
     不改动、不删除任何旧键，也不删任何记录。 */
  /* 旧的 SM-2 记录换成 FSRS 字段，不丢进度（启动和导入后各跑一次） */
  function upgradeSrs() {
    Object.keys(S).forEach(function (id) {
      var s = S[id];
      if (!s) return;
      if (!s.S) {
        s.S = Math.max(0.2, Number(s.ivl) || 0.2);
        s.D = 5;
        s.last = s.last || Date.now();
      }
    });
  }

  /* 单条记录的 D 修复，返回 1 表示改过。判据只此一处。
     migrateDifficulty（首开页面）与 bkRefresh（导入备份后）都调它——
     早先 bkRefresh 里手抄过一份，抄的是升级前的判据，漏掉了
     D=0 / '' / null / false / 负数 / (0,1)，两处就此分叉，
     而注释还写着「同一套判断」，下一个读代码的人只会改一边。
     所以收成一个函数，从结构上让它没法再分叉。
     (a) 脏值 / 缺字段 / 越出 [1,10]：一律兜默认难度 7.2。
         有效区间必须与 clampD 的 1..10 对齐，不能只写 isFinite(Number(s.D))：
         Number(null)、Number('')、Number(false) 全是 0，isFinite(0) 为真，
         于是 D=0 / '' / null / false 会从「非数字」和「>9」两道判定中间穿过去，
         原封不动留在库里，再一路带进 nextState 被 normD 钳成 1（当成最难），
         不是我们想要的 7.2（默认难度）。
     (b) D>9：数值合法但靠公式自己回不来（均值回归权重 w[7]=0.0046 近零），
         单独修。 */
  function repairD(s) {
    if (!s || typeof s !== 'object') return 0;
    if (!s.reps) return 0;                 /* 还没复习过的记录交给 FSRS 首评，不动 */
    var n = Number(s.D);
    if (!isFinite(n) || n < 1 || n > 10) { s.D = 7.2; return 1; }
    if (n > 9) { s.D = 7.2; return 1; }
    return 0;
  }

  /* 对 S 里所有记录跑一遍 repairD，返回改动的条数（调用方负责落盘） */
  function repairAllD() {
    var n = 0;
    Object.keys(S).forEach(function (id) { n += repairD(S[id]); });
    return n;
  }

  function migrateDifficulty() {
    if (!LS) return;
    try { if (LS.getItem(DMIG_K)) return; } catch (e) { return; }
    if (repairAllD()) save(SRS_K, S);
    try { LS.setItem(DMIG_K, '1'); } catch (e) { }
  }

  /* ---------- 载入牌组 ---------- */
  function loadDeck() {
    var s = document.createElement('script');
    s.src = 'decks/' + KEY + '.js';
    s.onload = init;
    s.onerror = function () {
      el.front.innerHTML = '<p class="loading">没找到 decks/' + KEY + '.js，检查一下牌组文件是否在旁边。</p>';
    };
    document.head.appendChild(s);
  }

  function init() {
    deck = window.WD_DECK;
    if (!deck) return;
    cards = deck.cards || [];
    S = load(SRS_K, {});
    upgradeSrs();
    migrateDifficulty();
    limit = Number(load(LIM_K, 20));
    el.dname.textContent = deck.name;
    if (el.dsub) el.dsub.textContent = deck.sub || '';
    if (el.limit) el.limit.value = String(limit);

    buildQueue(true);
    paintStats();
    bind();
  }

  /* ---------- 队列 ---------- */
  function buildQueue(first) {
    var now = Date.now();
    var due = [], fresh = [];
    cards.forEach(function (c, i) {
      var s = S[c.id];
      if (!s) fresh.push(i);
      else if (s.due && s.due <= now) due.push(i);
    });
    due.sort(function (a, b) { return (S[cards[a].id].due || 0) - (S[cards[b].id].due || 0); });

    day = load(DAY_K, { date: '', newDone: 0 });
    if (day.date !== todayStr()) day = { date: todayStr(), newDone: 0 };

    var room = limit === 0 ? fresh.length : Math.max(0, limit - day.newDone);
    queue = due.concat(fresh.slice(0, room));
    qi = -1;
    done = {};

    el.endbox.hidden = true;
    el.card.hidden = false;
    if (!queue.length) { showEnd(); return; }
    next();
  }

  function next() {
    /* 切卡第一件事：掐掉上一张卡还在排队的连播，否则新卡上会接着响上一张的音 */
    rpStop();
    revealed = false;
    qi++;
    el.back.hidden = true;
    el.front.hidden = false;
    el.grades.hidden = true;
    el.show.hidden = false;
    if (el.snd) el.snd.hidden = true;
    if (el.rp) el.rp.hidden = true;

    if (qi >= queue.length) { cur = null; showEnd(); return; }
    cur = cards[queue[qi]];
    renderFront(cur);
    paintStats();
  }

  function showEnd() {
    /* 本轮结束也要停：最后一张卡点过连播的话，播完这轮还可能在响 */
    rpStop();
    el.card.hidden = true;
    el.endbox.hidden = false;
    el.grades.hidden = true;
    el.show.hidden = true;
    if (el.snd) el.snd.hidden = true;
    if (el.rp) el.rp.hidden = true;

    var now = Date.now();
    var due = cards.filter(function (c) { var s = S[c.id]; return s && s.due && s.due <= now; }).length;
    var fresh = cards.filter(function (c) { return !S[c.id]; }).length;
    var msg = el.endmsg;
    if (due) msg.textContent = '还有 ' + due + ' 张已经到期，重新打开这一页就能接着练。';
    else if (fresh) msg.textContent = '今天的新卡额度用完了，明天再来，或者把「每天新卡」调大。';
    else msg.textContent = '全部卡片都安排好了，等记忆曲线到点再来。';
    if (limit === 0 && fresh) msg.textContent = '这一轮走完了。';
    paintStats();
  }

  /* ---------- 渲染 ---------- */
  function renderFront(c) {
    if (KEY === 'oral') {
      el.front.innerHTML =
        '<p class="zh-big">' + esc(c.zh) + '</p>' +
        '<p class="sub-hint">这句用英文怎么说？想好了翻面</p>';
      return;
    }
    el.front.innerHTML =
      '<div class="lab">看例句 · 填出空缺的词</div>' +
      '<div class="sent">' + (c.blank ? safeHTML(c.blank) : esc(c.ex)) + '</div>' +
      (c.tip ? '<button class="hintbtn" id="hint"><span class="tip">点一下看提示</span><em>' + esc(c.tip) + '</em></button>' : '');
    var hb = document.getElementById('hint');
    if (hb) hb.onclick = function (e) { e.stopPropagation(); hb.classList.add('on'); };
  }

  function renderBack(c) {
    if (KEY === 'oral') {
      var au = c.audio ? '<audio id="au" preload="auto" src="oral_audio/' + esc(c.audio) + '"></audio>' : '';
      var block = function (title, html) {
        return html ? '<div class="sec"><div class="sec-t">' + title + '</div><div class="sec-b">' + html + '</div></div>' : '';
      };
      el.back.innerHTML =
        '<p class="zh-line">' + esc(c.zh) + '</p>' +
        '<p class="en-big">' + esc(c.en) + '</p>' +
        au +
        (c.explain ? '<p class="explain">' + safeHTML(c.explain) + '</p>' : '') +
        (c.scene ? '<p class="scene">场景：' + safeHTML(c.scene) + '</p>' : '') +
        block('还可以这样说', safeHTML(c.similar)) +
        block('对方一般怎么回', safeHTML(c.reply)) +
        block('生词 / 搭配', safeHTML(c.words) + (c.colloc ? '<p class="colloc">' + esc(c.colloc) + '</p>' : ''));
      return;
    }
    var pic = c.img ? '<img class="pic" src="img/' + esc(c.img) + '.webp" alt="">' : '';
    var audio = c.snd ? '<audio id="au" preload="auto" src="audio/' + esc(c.snd) + '.mp3"></audio>' : '';
    var more = function (title, html) {
      return html ? '<details class="more"><summary>' + title + '</summary><div class="more-b">' + html + '</div></details>' : '';
    };
    el.back.innerHTML =
      '<p class="w">' + esc(c.w) + '</p>' +
      (c.ipa ? '<p class="ipa">' + esc(c.ipa) + '</p>' : '') +
      pic + audio +
      (c.pos ? '<span class="lv">' + esc(c.pos) + '</span>' : '') +
      ((c.exh || c.ex) ? '<p class="ex">' + (c.exh ? safeHTML(c.exh) : esc(c.ex)) + '</p>' : '') +
      (c.zh ? '<p class="zh">' + esc(c.zh) + '</p>' : '') +
      (c.scene ? '<p class="scene">' + safeHTML(c.scene) + '</p>' : '') +
      more('对话', safeHTML(c.dia)) + more('语法 / 搭配', safeHTML(c.gram));
  }

  /* ---------- 翻面 / 评分 ---------- */
  function reveal() {
    if (revealed || !cur) return;
    revealed = true;
    renderBack(cur);
    el.front.hidden = true;
    el.back.hidden = false;
    el.show.hidden = true;
    el.grades.hidden = false;
    paintPreview();
    var hasAudio = (KEY === 'oral' ? !!cur.audio : !!cur.snd);
    if (hasAudio) {
      if (el.snd) el.snd.hidden = false;
      if (el.rp) el.rp.hidden = false;
      play();
    }
  }

  /* ---------- 发音与连播 ----------
     默认行为一个字没改：点「再听一遍」/ 按 R / 翻面自动发音，都还是播一次。
     新增的只是底部那个「连播」按钮 —— 它显式传次数（默认 3），其余入口不传 = 1 次。
     不做自动播放：浏览器会拦截，也会打断用户的节奏。 */
  var RP_TIMES = 3;
  /* rpLeft：这首还剩几次没播（不含正在播的这一次）；rpAu：当前挂着的音频节点 */
  var rpLeft = 0, rpAu = null;

  /* 停掉连播并把音频掐断。切卡、本轮结束、重新开始播放前都要调：
     不调的话，上一张卡排着的「再播」会在新卡上继续响，就是串音。 */
  function rpStop() {
    rpLeft = 0;
    if (!rpAu) return;
    try { rpAu.onended = null; rpAu.pause(); } catch (e) { }
    rpAu = null;
  }

  function play(times) {
    var au = document.getElementById('au');
    if (!au) return;
    /* 先收掉上一轮（同一张卡重复点也算上一轮），避免叠着播 */
    rpStop();
    var n = Math.floor(Number(times) || 1);
    if (!isFinite(n) || n < 1) n = 1;
    if (n > 10) n = 10;                       /* 上限兜底，防止参数写错把音频锁死 */
    rpLeft = n - 1;
    rpAu = au;
    au.onended = function () {
      if (rpLeft <= 0) { rpLeft = 0; return; }
      rpLeft--;
      try { au.currentTime = 0; au.play().catch(function () { }); } catch (e) { }
    };
    try { au.currentTime = 0; au.play().catch(function () { }); } catch (e) { }
  }

  /* ---------- FSRS（与新版 Anki 同一套模型） ---------- */
  var FSRS = {
    w: [0.40255, 1.18385, 3.17355, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
        1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
        2.9898, 0.51655, 0.6621],
    decay: -0.5,
    factor: 19 / 81,
    retention: 0.9
  };

  function clampD(d) { return Math.min(10, Math.max(1, d)); }

  /* 旧记录的 D 可能缺失、是字符串、或干脆是脏值；统一兜到默认难度，
     否则公式会一路算出 NaN，界面上的「下次间隔」直接空白。
     数字但越界（D=0、D=-3、D=11）也要钳回 clampD 的 1..10——
     只判 isFinite 是不够的：Number(null)/Number('')/Number(false) 都是 0，
     会被当成"合法数字"放行（迁移有标志位、只跑一次，这里必须自己兜住）。 */
  function normD(d) {
    var n = Number(d);
    return isFinite(n) ? clampD(n) : 7.2;
  }

  function retrievability(elapsedDays, s) {
    if (!s || s <= 0) return 0;
    return Math.pow(1 + FSRS.factor * Math.max(0, elapsedDays) / s, FSRS.decay);
  }

  /* 给定卡片当前状态与评分 1-4，算出新的 S / D / 到期时间 */
  function nextState(prev, g, now) {
    var w = FSRS.w;
    var fresh = !prev || !prev.reps || !prev.S;
    var S0 = fresh ? 0 : prev.S;
    /* 旧记录可能没有 D / 是脏值，兜到学习阶段的默认难度，别让公式算出 NaN */
    var D0 = fresh ? 0 : normD(prev.D);
    var R = 0.9;

    if (!fresh) {
      var el = Math.max(0, (now - (prev.last || now)) / 864e5);
      R = retrievability(el, S0);
    }

    var dEasy = clampD(w[4] - Math.exp(w[5] * 3) + 1);   // D0(4)，做难度均值回归
    var S1, D1;

    if (fresh) {
      S1 = w[g - 1];
      D1 = clampD(w[4] - Math.exp(w[5] * (g - 1)) + 1);
    } else {
      /* 官方 FSRS-5：ΔD 先按 (10-D0)/9 线性阻尼，再对 D0(4) 做均值回归。
         少了这一步，D 会越加越猛、几次就顶到 10，间隔被压死。 */
      var dDamped = D0 - w[6] * (g - 3) * (10 - D0) / 9;
      D1 = clampD(w[7] * dEasy + (1 - w[7]) * dDamped);
      if (g === 1) {
        var sf = w[11] * Math.pow(D0, -w[12]) * (Math.pow(S0 + 1, w[13]) - 1) * Math.exp(w[14] * (1 - R));
        S1 = Math.min(sf, S0);
      } else {
        var bonus = (g === 2 ? w[15] : 1) * (g === 4 ? w[16] : 1);
        S1 = S0 * (1 + Math.exp(w[8]) * (11 - D0) * Math.pow(S0, -w[9]) * (Math.exp(w[10] * (1 - R)) - 1) * bonus);
        S1 = Math.max(S1, S0 * 1.01);
      }
      S1 = Math.max(0.1, S1);
    }

    /* 保留率 0.9 下的间隔正好约等于 S（天），再按上限收敛 */
    var days = g === 1 ? 0 : Math.min(3650, Math.max(1, Math.round(S1)));
    var due = now + (g === 1 ? 10 * 60 * 1000 : days * 864e5);
    return { S: S1, D: D1, due: due, days: days };
  }

  /* 学习步骤（和 Anki 一样的新卡节奏）：1 分钟 → 10 分钟 → 毕业 1 天 */
  var STEP_MIN = [1, 10];

  function learnState(prev, step, now, s, d) {
    /* 用 == null 判空而不是 || ：和 esc(0) 是同一类坑，
       d=0 会被 || 当成"没传"而悄悄换成 prev.D，钳制逻辑就白写了。 */
    var src = (d === undefined || d === null) ? (prev && prev.D) : d;
    return {
      phase: 'learn',
      step: step,
      due: now + STEP_MIN[step] * 60000,
      S: s || (prev && prev.S) || 0.4,
      D: clampD(normD(src))
    };
  }

  /* 入口：新卡/重学按学习步骤，复习卡走 FSRS */
  function schedule(prev, g, now) {
    var isNew = !prev || !prev.reps;
    var phase = isNew ? 'learn' : (prev.phase || 'review');
    var step = (prev && typeof prev.step === 'number') ? prev.step : (isNew ? 0 : null);

    if (phase === 'learn') {
      if (typeof step !== 'number') step = STEP_MIN.length - 1;
      if (g === 1) return learnState(prev, 0, now);
      if (g === 2) return learnState(prev, step, now);
      if (g === 3) {
        if (step + 1 < STEP_MIN.length) return learnState(prev, step + 1, now);
        return { phase: 'review', step: null, due: now + 864e5, S: 1, D: clampD(normD(prev && prev.D)) };
      }
      return { phase: 'review', step: null, due: now + 4 * 864e5, S: 4, D: clampD(normD(prev && prev.D)) };
    }

    /* 复习卡按「忘记」→ 掉回 10 分钟重学 */
    if (g === 1) {
      var ls = nextState(prev, 1, now);
      return learnState(prev, STEP_MIN.length - 1, now, ls.S, ls.D);
    }

    var st = nextState(prev, g, now);
    return { phase: 'review', step: null, S: st.S, D: st.D, due: st.due, days: st.days };
  }

  function fmtMin(m) {
    if (m >= 60) return Math.round(m / 60) + ' 小时';
    return m + ' 分钟';
  }

  function schedLabel(prev, g, now) {
    var st = schedule(prev, g, now);
    if (st.phase === 'learn') return fmtMin(Math.max(1, Math.round((st.due - now) / 60000)));
    return fmtDays(st.days || Math.round((st.due - now) / 864e5));
  }

  function fmtDays(days) {
    if (days < 1) return '1 天';
    if (days < 30) return days + ' 天';
    if (days < 365) return Math.round(days / 30) + ' 个月';
    return (Math.round(days / 365 * 10) / 10) + ' 年';
  }

  /* 四个按钮上显示下一档的间隔 */
  function paintPreview() {
    if (!cur) return;
    var now = Date.now();
    for (var g = 1; g <= 4; g++) {
      var e = document.querySelector('.g[data-g="' + g + '"] .next');
      if (!e) continue;
      e.textContent = schedLabel(S[cur.id] || { reps: 0 }, g, now);
    }
  }

  function grade(g) {
    if (!cur) return;
    var now = Date.now();
    var prev = S[cur.id] || { reps: 0 };
    var isNew = !prev.reps;
    var st = schedule(prev, g, now);

    S[cur.id] = {
      S: st.S,
      D: st.D,
      due: st.due,
      last: now,
      reps: (prev.reps || 0) + 1,
      lapses: (prev.lapses || 0) + (g === 1 ? 1 : 0),
      phase: st.phase,
      step: (typeof st.step === 'number') ? st.step : null
    };

    if (isNew) {
      day.newDone = (day.newDone || 0) + 1;
      day.date = todayStr();
      save(DAY_K, day);
    }
    /* 这张卡真正走完本轮（回到 review 阶段）才记进已完成集合 */
    if (st.phase === 'review') done[cur.id] = true;

    save(SRS_K, S);
    paintStats();

    if (st.phase === 'learn') {
      var back = queue[qi];
      var at = Math.min(queue.length, qi + 5);   // 隔三四张再出现，别紧接着重来
      queue.splice(at, 0, back);
    }
    next();
  }

  /* ---------- 统计 ---------- */
  /* 本轮剩余 = 队列里还没轮到、且本轮还没走完的唯一卡数。
     学习阶段的卡会被插回队列，所以必须按「唯一卡」去重，不能拿 queue.length 直接减。 */
  function countLeft() {
    if (!queue.length || qi < 0) return 0;
    var seen = {}, n = 0, i, id;
    for (i = qi; i < queue.length; i++) {
      id = queue[i];
      if (id === undefined || id === null) continue;
      if (done[id] || seen[id]) continue;
      seen[id] = 1; n++;
    }
    return n;
  }

  /* 上次真正写进 STAT_K 的值。paintStats 每翻一张卡就调一次、每轮至少 7 次，
     而旧代码每次都无条件 save()，等于每张卡都往 localStorage 写一遍同样的内容。
     这里只在 learned 或 date 真的变了才写：既省写入放大，也不制造无意义的
     storage 事件（同源其它标签页会因此被唤醒）。 */
  var statWrote = null;

  function paintStats() {
    var learned = 0;
    for (var k in S) if (S[k] && S[k].reps) learned++;
    var total = cards.length || 1;
    var p = learned / total * 100;
    el.fill.style.width = (learned && p < 0.6 ? 0.6 : p) + '%';
    if (el.done) el.done.textContent = String(day.newDone || 0);
    if (el.goal) el.goal.textContent = String(limit === 0 ? '不限' : limit);
    if (el.due) el.due.textContent = String(countLeft());

    var today = todayStr();
    if (statWrote && statWrote.learned === learned && statWrote.date === today &&
        statWrote.total === cards.length) return;
    /* total 也一起比：换牌组（words/oral）时 learned 可能碰巧相同，
       但 total 不同，统计本身还是该更新一次。 */
    statWrote = { learned: learned, date: today, total: cards.length };
    save(STAT_K, { learned: learned, total: cards.length, date: today });
  }

  /* ---------- 学习进度备份（导出 / 导入） ----------
     进度只存在这台设备的浏览器里，换设备就全丢；这里补一个不用联网的搬运方式。
     只碰 BK_CORE 白名单里的键，其余键一律不读、不写、不删。 */
  var BK_VER = 1;
  var BK_CORE = [
    'wd.srs.words', 'wd.day.words', 'wd.limit.words', 'wd.stat.words',
    'wd.srs.oral', 'wd.day.oral', 'wd.limit.oral', 'wd.stat.oral',
    /* 迁移标志位必须一起搬：漏了它，导入后重开本页会被上面的迁移逻辑当成旧数据清掉。
       难度迁移的标志位带版本号（damp → damp2），新旧键都留着：
       老备份里只有 damp，新代码只认 damp2，两边都搬才能让老备份导入后不重复迁移。 */
    'wd.migr.words.14706', 'wd.migr.oral.9004',
    'wd.migr.damp.words', 'wd.migr.damp.oral',
    'wd.migr.damp2.words', 'wd.migr.damp2.oral'
  ];
  var BK_BUILD = 'wd.build.v1';        /* 造句记录，体积可能很大，默认不塞进主文件 */
  /* 与 study.html 的 #limit 选项一一对应，这里是唯一事实源：
     :1010 导入校验与 :1118 导入后兜底都读它。加了档位却忘了同步这里，
     用户设成新档位导出再导入就会被静默丢弃（例如 50 → 变回 20）。 */
  var BK_LIMS = [0, 10, 20, 40, 50];
  /* 两个牌组的卡片数（decks/words.js 14706 张、decks/oral.js 9004 条）。
     只用于导入时提醒「这份备份来自多大的牌组」，不影响任何数据读写。 */
  var BK_TOTAL = { words: 14706, oral: 9004 };
  /* 造句记录超过这个体积就默认不勾选，并提示可能导不进来（浏览器配额约 5 MB） */
  var BK_BUILD_WARN = 4 * 1024 * 1024;
  var bkState = { note: '', bad: false, build: false, plan: null };

  function bkRaw(k) {
    if (!LS) return null;
    try { return LS.getItem(k); } catch (e) { return null; }
  }

  function bkPad(n) { return (n < 10 ? '0' : '') + n; }

  function bkToday() {
    var d = new Date();
    return d.getFullYear() + '-' + bkPad(d.getMonth() + 1) + '-' + bkPad(d.getDate());
  }

  function bkDayNum(s) {
    var a = String(s || '').split('-');
    if (a.length < 3) return 0;
    return Number(a[0]) * 10000 + Number(a[1]) * 100 + Number(a[2]);
  }

  /* 字符数 × 2 ≈ 实际占用的字节数（浏览器按 UTF-16 计） */
  function bkSizeOf(keys) {
    var n = 0;
    keys.forEach(function (k) {
      var v = bkRaw(k);
      if (v) n += k.length + v.length;
    });
    return n * 2;
  }

  function bkFmtSize(n) {
    if (!n) return '0 字节';
    if (n < 1024) return n + ' 字节';
    if (n < 1048576) return (Math.round(n / 102.4) / 10) + ' KB';
    return (Math.round(n / 104857.6) / 10) + ' MB';
  }

  function bkCount(dk) {
    var srs = load('wd.srs.' + dk, {}), st = load('wd.stat.' + dk, {}), dy = load('wd.day.' + dk, {});
    var n = 0, k;
    for (k in srs) if (srs[k] && srs[k].reps) n++;
    return {
      learned: n,
      total: Number(st && st.total) || 0,
      today: (dy && dy.date === todayStr()) ? (Number(dy.newDone) || 0) : 0
    };
  }

  function bkHasBuild() { return !!bkRaw(BK_BUILD); }

  /* ---------- 面板 ---------- */
  function bkOpen() {
    if (!el.bkwrap) return;
    bkState = { note: '', bad: false, build: false, plan: null };
    bkHome();
    el.bkwrap.hidden = false;
  }

  function bkClose() {
    if (!el.bkwrap) return;
    el.bkwrap.hidden = true;
    bkState.plan = null;
    if (el.card && !el.card.hidden) paintStats();
  }

  function bkNote(html) {
    return bkState.note ? '<p class="bknote' + (bkState.bad ? ' bad' : '') + '">' + html + '</p>' : '';
  }

  function bkHome() {
    var w = bkCount('words'), o = bkCount('oral');
    var core = bkSizeOf(BK_CORE), bsz = bkSizeOf([BK_BUILD]);
    var tooBig = bsz > BK_BUILD_WARN;
    el.bkbody.innerHTML =
      '<p class="bkp">进度只存在这台设备的浏览器里。换电脑、重装系统、清理浏览数据之前，先导出一份带走。</p>' +
      '<ul class="bkl">' +
        '<li>单词：已学 <b>' + w.learned + '</b> / ' + w.total + ' 张 · 今日 <b>' + w.today + '</b> 张</li>' +
        '<li>口语：已学 <b>' + o.learned + '</b> / ' + o.total + ' 条 · 今日 <b>' + o.today + '</b> 条</li>' +
        '<li>学习进度占 <b>' + bkFmtSize(core) + '</b>' +
          (bsz ? '，另有造句记录 <b>' + bkFmtSize(bsz) + '</b>' : '') + '</li>' +
      '</ul>' +
      bkNote(esc(bkState.note)) +
      (bkHasBuild()
        ? '<label class="bkchk"><input type="checkbox" id="bkbuild"' + (bkState.build ? ' checked' : '') +
          '> 连造句记录一起导出（文件更大）</label>' +
          (tooBig
            ? '<p class="bkwarn">造句记录已经有 <b>' + bkFmtSize(bsz) + '</b>，比浏览器 5 MB 的存储上限还大，' +
              '带上的话很可能导不回来。建议不勾选，只带走学习进度。</p>'
            : '')
        : '');
    el.bkacts.innerHTML =
      '<button class="bkbtn main" id="bkdo">导出进度</button>' +
      '<button class="bkbtn" id="bkin">导入进度</button>' +
      '<button class="bkbtn plain" id="bkclose">关闭</button>';
  }

  /* ---------- 导出 ---------- */
  function bkCollect(withBuild) {
    var keys = BK_CORE.slice(), data = {};
    if (withBuild) keys.push(BK_BUILD);
    keys.forEach(function (k) {
      var v = bkRaw(k);
      if (v) data[k] = v;
    });
    return data;
  }

  function bkDoExport() {
    if (!LS) { bkState.note = '这个浏览器不让网页存本地数据（可能开着无痕模式），没法导出。'; bkState.bad = true; bkHome(); return; }
    var data = bkCollect(bkState.build);
    var day = bkToday();
    /* schema: 数据结构版本（同 ver，另立一个名字给外部工具看）
       decks:  这份备份里每个牌组有多少张卡，导入方用来比对牌组规模
       deck:   导出时正打开的牌组 */
    /* decks: 这份备份里各牌组有多少张卡，导入方用来比对牌组规模。
       当前打开的牌组用真实卡片数（cards.length），另一个用已知总数——
       不能两个都填 cards.length，否则在口语页导出会把 9004 记成单词数。 */
    var dw = KEY === 'words' && cards.length ? cards.length : BK_TOTAL.words;
    var dol = KEY === 'oral' && cards.length ? cards.length : BK_TOTAL.oral;
    var pack = {
      app: '词罐', kind: 'study-backup', ver: BK_VER, schema: BK_VER,
      at: Date.now(), date: day, deck: KEY,
      decks: { words: dw, oral: dol },
      data: data
    };
    var txt = JSON.stringify(pack);
    var name = '词罐-学习进度-' + day + '.json';
    var url = '';
    try {
      url = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { } }, 3000);
    } catch (e) {
      bkState.note = '导出失败：' + ((e && e.message) || '浏览器不支持下载');
      bkState.bad = true;
      bkHome();
      return;
    }
    bkState.note = '已导出 ' + name + '（' + bkFmtSize(txt.length * 2) + '）。';
    bkState.bad = false;
    bkHome();
  }

  /* ---------- 导入：第一步，读文件并校验 ---------- */
  function bkDoImport() {
    if (!LS) { bkState.note = '这个浏览器不让网页存本地数据（可能开着无痕模式），没法导入。'; bkState.bad = true; bkHome(); return; }
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.id = 'bkfile';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      inp.remove();
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () { bkRead(String(fr.result || ''), f.name); };
      fr.onerror = function () { bkState.note = '这个文件读不出来，换个文件试试。'; bkState.bad = true; bkHome(); };
      fr.readAsText(f);
    };
    inp.click();
  }

  function bkRead(text, name) {
    var r = bkParse(text, name);
    if (r.err) { bkState.note = r.err; bkState.bad = true; bkHome(); return; }
    bkState.plan = r;
    bkConfirm(r);
  }

  /* 校验：版本字段 + 键名白名单 + 每条值必须是合法 JSON 字符串 */
  function bkParse(text, name) {
    var o;
    try { o = JSON.parse(text); } catch (e) { return { err: '这不是一个 JSON 文件，可能选错了。' }; }
    if (!o || typeof o !== 'object' || o.kind !== 'study-backup') {
      return { err: '这不是词罐的进度备份文件（缺少 study-backup 标记）。' };
    }
    var ver = Number(o.ver);
    if (!isFinite(ver) || ver < 1) return { err: '备份文件里没有版本号，没法确认格式。' };
    if (ver > BK_VER) return { err: '这份备份来自更新的词罐（格式 v' + ver + '），当前页面只认到 v' + BK_VER + '。' };
    var src = o.data;
    if (!src || typeof src !== 'object') return { err: '备份文件里没有进度数据。' };

    var data = {}, bad = 0, skip = 0;
    BK_CORE.concat([BK_BUILD]).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) return;
      var v = src[k];
      if (typeof v !== 'string' || !v) { bad++; return; }
      try { JSON.parse(v); } catch (e) { bad++; return; }
      data[k] = v;
    });
    Object.keys(src).forEach(function (k) { if (BK_CORE.indexOf(k) < 0 && k !== BK_BUILD) skip++; });
    if (!Object.keys(data).length) return { err: '备份里没有能识别的学习记录，可能不是学习页导出的文件。' };
    return {
      data: data, bad: bad, skip: skip, ver: ver,
      date: o.date || '', name: name, decks: o.decks || null, deck: o.deck || ''
    };
  }

  /* 牌组规模对不上时，别让用户以为「全丢了」，把差在哪里说清楚。
     当前打开的牌组能逐卡核对（cards 里有真实卡号），另一个牌组只能比总数。 */
  function bkDeckWarn(plan) {
    var html = '', i, dk, name, list = ['words', 'oral'];
    for (i = 0; i < list.length; i++) {
      dk = list[i];
      var raw = plan.data['wd.srs.' + dk];
      if (!raw) continue;
      name = dk === 'oral' ? '口语' : '单词';
      var rec = bkObj(raw);
      var srcTotal = Number(plan.decks && plan.decks[dk]) || BK_TOTAL[dk];
      var unknown = 0;
      if (dk === KEY && cards.length) {
        /* 备份记录的卡号在当前牌组里找不到 → 牌组换过版本，这些卡排不进队列 */
        var ids = {};
        cards.forEach(function (c) { ids[c.id] = 1; });
        for (var id in rec) if (rec[id] && !ids[id]) unknown++;
      }
      if (unknown) {
        html += '<p class="bkwarn">这份备份里有 <b>' + unknown + '</b> 条' + name +
          '记录的卡片，在当前的牌组里找不到（牌组换过版本）。这些记录会照样存下来，' +
          '但暂时排不进今天的学习队列——不会报错，也不会影响其它卡片。</p>';
      } else if (srcTotal && BK_TOTAL[dk] && srcTotal !== BK_TOTAL[dk]) {
        html += '<p class="bkwarn">这份备份来自 <b>' + srcTotal + '</b> ' +
          (dk === 'oral' ? '条' : '张卡') + '的' + name + '牌组，本机是 <b>' + BK_TOTAL[dk] +
          '</b>。多出来的记录会存下来但排不进队列，本机多出来的卡片保持原样。</p>';
      }
    }
    return html;
  }

  function bkPlanSummary(plan) {
    var li = '', d = plan.data;
    ['words', 'oral'].forEach(function (dk) {
      var raw = d['wd.srs.' + dk];
      if (!raw) return;
      var n = 0, o = {};
      try { o = JSON.parse(raw) || {}; } catch (e) { o = {}; }
      for (var k in o) if (o[k] && o[k].reps) n++;
      li += '<li>' + (dk === 'words' ? '单词' : '口语') + '记录 <b>' + n + '</b> 条</li>';
    });
    if (d[BK_BUILD]) li += '<li>造句记录 <b>' + bkFmtSize(String(d[BK_BUILD]).length * 2) + '</b></li>';
    if (plan.bad) li += '<li>另有 <b>' + plan.bad + '</b> 条损坏记录，已跳过</li>';
    if (plan.skip) li += '<li>另有 <b>' + plan.skip + '</b> 个不属于学习进度的键，已忽略</li>';
    return li;
  }

  function bkConfirm(plan) {
    var bsz = plan.data[BK_BUILD] ? String(plan.data[BK_BUILD]).length * 2 : 0;
    el.bkbody.innerHTML =
      '<p class="bkp">备份文件：<b>' + esc(plan.name || '未命名') + '</b>' +
        (plan.date ? '（' + esc(plan.date) + ' 导出）' : '') + '</p>' +
      '<ul class="bkl">' + bkPlanSummary(plan) + '</ul>' +
      bkDeckWarn(plan) +
      (bsz
        ? '<label class="bkchk"><input type="checkbox" id="bkimpbuild"> 连造句记录一起导入（' +
          bkFmtSize(bsz) + (bsz > BK_BUILD_WARN ? '，太大，多半放不下' : '') + '）</label>'
        : '') +
      '<p class="bkwarn">导入会覆盖这台设备上同名的学习记录：同一张卡以复习时间较近的一条为准，今天的计数取两边较大的值。' +
        '这台设备上已有、备份里没有的卡片会原样保留，不会被删掉。</p>';
    el.bkacts.innerHTML =
      '<button class="bkbtn main" id="bkyes">确定导入</button>' +
      '<button class="bkbtn" id="bkcancel">取消</button>';
  }

  /* ---------- 合并规则 ---------- */
  function bkObj(raw) {
    var v = null;
    try { v = JSON.parse(raw); } catch (e) { v = null; }
    return (v && typeof v === 'object' && !(v instanceof Array)) ? v : {};
  }

  /* 逐卡合并：同 id 两边的记录，谁的 last 更近用谁 —— 两边学过的都不会丢 */
  function bkMergeSrs(mine, theirs) {
    var L = bkObj(mine), I = bkObj(theirs), n = 0, keep = 0;
    Object.keys(I).forEach(function (id) {
      var b = I[id];
      if (!b || typeof b !== 'object') return;
      var a = L[id];
      if (!a || typeof a !== 'object') { L[id] = b; n++; return; }
      if ((Number(b.last) || 0) > (Number(a.last) || 0)) { L[id] = b; n++; } else keep++;
    });
    return { val: L, n: n, keep: keep };
  }

  /* 今日计数不能跨设备相加（会虚高），同一天取较大值；日期不同就留今天那份 */
  function bkMergeDay(mine, theirs) {
    var a = null, b = null;
    try { a = JSON.parse(mine); } catch (e) { a = null; }
    try { b = JSON.parse(theirs); } catch (e) { b = null; }
    if (!b || typeof b !== 'object') return null;
    if (!a || typeof a !== 'object') return { date: b.date || '', newDone: Number(b.newDone) || 0 };
    var ad = String(a.date || ''), bd = String(b.date || ''), T = todayStr();
    if (ad === T && bd === T) return { date: T, newDone: Math.max(Number(a.newDone) || 0, Number(b.newDone) || 0) };
    if (ad === T) return { date: ad, newDone: Number(a.newDone) || 0 };
    if (bd === T) return { date: bd, newDone: Number(b.newDone) || 0 };
    return bkDayNum(bd) > bkDayNum(ad)
      ? { date: bd, newDone: Number(b.newDone) || 0 }
      : { date: ad, newDone: Number(a.newDone) || 0 };
  }

  /* 造句记录：按词合并，保留练得更多的那份，总数取较大值不叠加 */
  function bkMergeBuild(mine, theirs) {
    var L = bkObj(mine), I = bkObj(theirs), n = 0;
    if (!L.words || typeof L.words !== 'object') L.words = {};
    var iw = (I.words && typeof I.words === 'object') ? I.words : {};
    Object.keys(iw).forEach(function (k) {
      var b = iw[k], a = L.words[k];
      if (!b || typeof b !== 'object') return;
      var bt = (b.tries && b.tries.length) || 0, at = (a && a.tries && a.tries.length) || 0;
      if (!a || bt > at) { L.words[k] = b; n++; }
    });
    L.total = Math.max(Number(L.total) || 0, Number(I.total) || 0);
    return { val: L, n: n };
  }

  /* 先试写一段和备份同样长的占位串：写得进去才说明放得下。
     写完立刻读回来比一遍 —— 有些浏览器（隐私模式的降级实现）会接受写入
     但存不进去，这时必须在这里就发现，绝不能等写了真数据才发现。
     need 是「净增量」（字符数，浏览器按 UTF-16 双字节计费）。
     占位串上限 8 MB：再大的备份（比如带上十几 MB 的造句记录）本来也塞不进
     浏览器配额，用 8 MB 探测已足够判定；真放不下时 bkCommit + bkVerify 还会兜底。 */
  function bkFiller(n) {
    var cap = 8 * 1024 * 1024;
    if (n > cap) n = cap;
    var s = 'x';
    while (s.length < n) s += s;
    return s.slice(0, n);
  }

  function bkRoom(need) {
    var probe = 'wd.bk.probe', s = bkFiller(Math.max(1, need)), back;
    try { LS.removeItem(probe); } catch (e) { }
    try {
      LS.setItem(probe, s);
    } catch (e) {
      try { LS.removeItem(probe); } catch (e2) { }
      return { ok: false, why: 'quota' };
    }
    back = bkRaw(probe);
    try { LS.removeItem(probe); } catch (e) { }
    if (back !== s) return { ok: false, why: 'fake' };   /* 写了但没真正落盘 */
    return { ok: true };
  }

  /* 逐个写，任何一个写失败就把已写的键还原，不留半截状态。
     返回 old（写之前的快照），供回读校验失败时再还原一次。 */
  function bkCommit(writes) {
    var keys = Object.keys(writes), old = {}, i;
    for (i = 0; i < keys.length; i++) old[keys[i]] = bkRaw(keys[i]);
    for (i = 0; i < keys.length; i++) {
      try { LS.setItem(keys[i], writes[keys[i]]); }
      catch (e) {
        bkRollback(writes, old);
        return { ok: false, old: old, quota: !!(e && (e.name === 'QuotaExceededError' || e.code === 22)), msg: (e && e.message) || '写入失败' };
      }
    }
    return { ok: true, n: keys.length, old: old };
  }

  /* 写完立刻回读：三关都过才算真存下来。
     ① getItem 拿回来必须和刚写进去的一模一样（防截断、防假接受写入）
     ② 解析回来必须是对象，条数与写进去的一致（防「字符串对但内容坏」）
     ③ 键要能在存储枚举里看到（防「单键能读、整体没落盘」的降级实现）
     某些浏览器（尤其隐私模式）会「接受写入但不真正落盘」，这时界面如果照常
     报成功，用户刷新后进度全丢 —— 比不导出更伤人。 */
  function bkVerify(writes) {
    var keys = Object.keys(writes), i, k, back, a, b, listed = null;
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      back = bkRaw(k);
      if (back !== writes[k]) return { ok: false, key: k, why: 'write' };
    }
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (k.indexOf('wd.srs.') !== 0) continue;
      a = bkObj(writes[k]); b = bkObj(bkRaw(k));
      if (Object.keys(a).length !== Object.keys(b).length) return { ok: false, key: k, why: 'count' };
    }
    try {
      listed = {};
      for (i = 0; i < LS.length; i++) listed[LS.key(i)] = 1;
    } catch (e) { listed = null; }   /* 有些环境不给枚举，不强求 */
    if (listed) {
      for (i = 0; i < keys.length; i++) {
        if (!listed[keys[i]]) return { ok: false, key: keys[i], why: 'missing' };
      }
    }
    return { ok: true };
  }

  /* 回读失败时把本次写过的键全部还原，绝不留下半截进度 */
  function bkRollback(writes, old) {
    Object.keys(writes).forEach(function (k) {
      try {
        if (old[k] === null || old[k] === undefined) LS.removeItem(k);
        else LS.setItem(k, old[k]);
      } catch (e) { }
    });
  }

  /* ---------- 导入：第二步，真正写进去 ---------- */
  function bkApply(withBuild) {
    var plan = bkState.plan;
    if (!plan || !LS) return;
    var d = plan.data, writes = {}, stat = { srs: 0, keep: 0, day: 0, lim: 0, build: 0 };

    ['words', 'oral'].forEach(function (dk) {
      var kSrs = 'wd.srs.' + dk, kDay = 'wd.day.' + dk, kLim = 'wd.limit.' + dk;
      if (d[kSrs]) {
        var m = bkMergeSrs(bkRaw(kSrs), d[kSrs]);
        writes[kSrs] = JSON.stringify(m.val);
        stat.srs += m.n; stat.keep += m.keep;
      }
      if (d[kDay]) {
        var dy = bkMergeDay(bkRaw(kDay), d[kDay]);
        if (dy) { writes[kDay] = JSON.stringify(dy); stat.day++; }
      }
      if (d[kLim] !== undefined && BK_LIMS.indexOf(Number(d[kLim])) >= 0) {
        writes[kLim] = d[kLim]; stat.lim++;
      }
      /* wd.stat.* 是派生出来的统计，先照搬（另一个牌组的进度条要用），
         当前牌组随后会被 paintStats 按真实进度重算 */
      if (d['wd.stat.' + dk]) writes['wd.stat.' + dk] = d['wd.stat.' + dk];
    });

    ['wd.migr.words.14706', 'wd.migr.oral.9004',
      'wd.migr.damp.words', 'wd.migr.damp.oral',
      'wd.migr.damp2.words', 'wd.migr.damp2.oral'].forEach(function (k) {
        if (d[k]) writes[k] = d[k];   /* 标记位照搬，避免下次打开被迁移逻辑清掉进度 */
      });

    if (withBuild && d[BK_BUILD]) {
      var mb = bkMergeBuild(bkRaw(BK_BUILD), d[BK_BUILD]);
      writes[BK_BUILD] = JSON.stringify(mb.val);
      stat.build = mb.n;
    }

    /* 体积探测：净增量 = 要写的总量 − 会被覆盖掉的旧值。
       探测不只是「能不能塞下」，还要确认写完读得回来（见 bkRoom）。 */
    var need = 0;
    Object.keys(writes).forEach(function (k) {
      need += k.length + writes[k].length;
      var o = bkRaw(k);
      if (o) need -= k.length + o.length;
    });
    if (need > 0) {
      var room = bkRoom(need);
      if (!room.ok) {
        if (room.why === 'fake') {
          bkState.note = '这台设备的浏览器没有真正保存数据（写进去再读回来是空的）。' +
            '为了不让你误以为进度已导入，这次导入没有执行，原有进度保持不变。' +
            '可以换一个浏览器（Chrome / Edge 的普通窗口）再试。';
          bkState.bad = true;
          bkHome();
          return;
        }
        if (withBuild && d[BK_BUILD]) {
          bkQuota(need, stat);
          return;
        }
        bkState.note = '这台设备的浏览器存储放不下这份备份：还差约 ' + bkFmtSize(need * 2) +
          '。可以先在图鉴 / 造句页清理一些记录，或者换一台设备导入。';
        bkState.bad = true;
        bkHome();
        return;
      }
    }

    var r = bkCommit(writes);
    if (!r.ok) {
      bkState.note = r.quota
        ? '浏览器存储空间不够，导入没有执行（原有进度没有改动）：还差约 ' + bkFmtSize(need * 2) + '。'
        : '导入失败（原有进度已还原）：' + r.msg;
      bkState.bad = true;
      bkHome();
      return;
    }

    /* 回读校验失败 = 浏览器假接受写入。必须整批还原，并把真实原因说清楚，
       否则用户会以为进度带过来了，刷新后才发现全丢。 */
    var vf = bkVerify(writes);
    if (!vf.ok) {
      bkRollback(writes, r.old);
      bkState.note = '这台设备的浏览器没有把数据真正存下来（写入后读回来的内容对不上）。' +
        '为了不让你误以为进度已导入，这次导入已经整体撤销，原有进度保持不变。' +
        '可以换一个浏览器（Chrome / Edge 的普通窗口）再试。';
      bkState.bad = true;
      bkHome();
      return;
    }

    bkRefresh();
    bkState.plan = null;
    bkState.bad = false;
    bkState.note = '导入完成：更新 ' + stat.srs + ' 条记录' +
      (stat.keep ? '，保留本机较新的 ' + stat.keep + ' 条' : '') +
      (stat.build ? '，造句 ' + stat.build + ' 条' : '') + '。';
    bkHome();
  }

  function bkQuota(need, stat) {
    el.bkbody.innerHTML =
      '<p class="bkp">这份备份连造句记录一起导入会超出浏览器的存储上限。</p>' +
      '<ul class="bkl">' +
        '<li>还差约 <b>' + bkFmtSize(need * 2) + '</b></li>' +
        '<li>浏览器给每个站点的存储一般只有 5 MB 左右</li>' +
      '</ul>' +
      '<p class="bkwarn">可以只导入学习进度、不导入造句记录；原有进度不会被清空。</p>';
    el.bkacts.innerHTML =
      '<button class="bkbtn main" id="bkcore">只导入学习进度</button>' +
      '<button class="bkbtn" id="bkcancel">取消</button>';
  }

  /* 导入后把内存里的状态重新读一遍，统计和队列立刻刷新 */
  function bkRefresh() {
    S = load(SRS_K, {});
    upgradeSrs();
    /* 备份可能来自公式修好之前的旧版本，里面会带着被旧公式顶坏的 D。
       而 migrateDifficulty 有一次性标志位，备份若一并带了该标志位就会跳过修复，
       坏数据会被永远留着。所以这里不等标志位，直接修一遍（不碰标志位、不删任何键）。
       判据用 repairD()，与 migrateDifficulty 同一个函数——这里以前手抄过一份，
       抄漏了 D=0/null/负数，导致两条路径得出的 D 不一样。 */
    if (repairAllD()) save(SRS_K, S);
    migrateDifficulty();
    limit = Number(load(LIM_K, 20));
    if (BK_LIMS.indexOf(limit) < 0) limit = 20;
    if (el.limit) el.limit.value = String(limit);
    day = load(DAY_K, { date: '', newDone: 0 });
    buildQueue(true);
    paintStats();
  }

  function bkBind() {
    if (el.bk) el.bk.addEventListener('click', bkOpen);
    if (!el.bkwrap) return;
    el.bkwrap.addEventListener('click', function (e) {
      if (e.target === el.bkwrap) { bkClose(); return; }
      var b = e.target.closest('button');
      if (b && b.id === 'bkclose') { bkClose(); return; }
      if (b && b.id === 'bkdo') { bkState.build = !!(document.getElementById('bkbuild') && document.getElementById('bkbuild').checked); bkDoExport(); return; }
      if (b && b.id === 'bkin') { bkDoImport(); return; }
      /* 造句记录默认不导入：体积大、和学习进度不是一回事，必须用户主动勾选 */
      if (b && b.id === 'bkyes') {
        var cb = document.getElementById('bkimpbuild');
        bkApply(!!(cb && cb.checked));
        return;
      }
      if (b && b.id === 'bkcore') { bkApply(false); return; }
      if (b && b.id === 'bkcancel') { bkState.plan = null; bkState.note = '已取消，没有改动任何进度。'; bkState.bad = false; bkHome(); return; }
    });
  }

  /* ---------- 事件 ---------- */
  function bind() {
    bkBind();
    el.card.addEventListener('click', function (e) {
      if (e.target.closest('.hintbtn')) return;
      reveal();
    });
    el.show.addEventListener('click', reveal);

    el.grades.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-g]');
      if (b) grade(Number(b.dataset.g));
    });

    /* 「再听一遍」和 R 键都只播一次；连播按钮才传次数。
       这里包一层不传参，免得浏览器把点击事件对象当次数传进来。 */
    if (el.snd) el.snd.addEventListener('click', function () { play(); });
    if (el.rp) {
      /* 按钮文字由 RP_TIMES 生成，改次数不用再动 HTML，两处不会写岔 */
      el.rp.textContent = '🔁 连播 ' + RP_TIMES + ' 次';
      el.rp.addEventListener('click', function () { play(RP_TIMES); });
    }

    if (el.limit) el.limit.addEventListener('change', function () {
      limit = Number(el.limit.value);
      save(LIM_K, limit);
      buildQueue(true);
      paintStats();
    });

    document.addEventListener('keydown', function (e) {
      /* 备份面板打开时，快捷键交给面板自己处理，免得回车/空格误翻卡或误评分 */
      if (el.bkwrap && !el.bkwrap.hidden) {
        if (e.key === 'Escape') { e.preventDefault(); bkClose(); }
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (!revealed) reveal();
        return;
      }
      if (e.key === 'r' || e.key === 'R') { if (revealed) play(); return; }
      if (!revealed) return;
      if (e.key >= '1' && e.key <= '4') grade(Number(e.key));
    });
  }

  loadDeck();
})();
