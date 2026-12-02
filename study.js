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

  var deck = null, cards = [], S = {}, queue = [], qi = -1, cur = null, revealed = false;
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
    limit: document.getElementById('limit'),
    endbox: document.getElementById('endbox'),
    endmsg: document.getElementById('endmsg')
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
  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtGap(ms) {
    var m = Math.round(ms / 60000);
    if (m < 60) return m + ' 分钟';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' 小时';
    return Math.round(h / 24) + ' 天';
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
    /* 旧的 SM-2 记录换成 FSRS 字段，不丢进度 */
    Object.keys(S).forEach(function (id) {
      var s = S[id];
      if (s && !s.S) {
        s.S = Math.max(0.2, Number(s.ivl) || 0.2);
        s.D = 5;
        s.last = s.last || Date.now();
      }
    });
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

    el.endbox.hidden = true;
    el.card.hidden = false;
    if (!queue.length) { showEnd(); return; }
    next();
  }

  function next() {
    revealed = false;
    qi++;
    el.back.hidden = true;
    el.front.hidden = false;
    el.grades.hidden = true;
    el.show.hidden = false;
    if (el.snd) el.snd.hidden = true;

    if (qi >= queue.length) { showEnd(); return; }
    cur = cards[queue[qi]];
    renderFront(cur);
    paintStats();
  }

  function showEnd() {
    el.card.hidden = true;
    el.endbox.hidden = false;
    el.grades.hidden = true;
    el.show.hidden = true;
    if (el.snd) el.snd.hidden = true;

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
      '<div class="sent">' + (c.blank || esc(c.ex)) + '</div>' +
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
        (c.explain ? '<p class="explain">' + c.explain + '</p>' : '') +
        (c.scene ? '<p class="scene">场景：' + esc(c.scene) + '</p>' : '') +
        block('还可以这样说', c.similar) +
        block('对方一般怎么回', c.reply) +
        block('生词 / 搭配', c.words + (c.colloc ? '<p class="colloc">' + esc(c.colloc) + '</p>' : ''));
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
      ((c.exh || c.ex) ? '<p class="ex">' + (c.exh || esc(c.ex)) + '</p>' : '') +
      (c.zh ? '<p class="zh">' + esc(c.zh) + '</p>' : '') +
      (c.scene ? '<p class="scene">' + c.scene + '</p>' : '') +
      more('对话', c.dia) + more('语法 / 搭配', c.gram);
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
      play();
    }
  }

  function play() {
    var au = document.getElementById('au');
    if (!au) return;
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

  function retrievability(elapsedDays, s) {
    if (!s || s <= 0) return 0;
    return Math.pow(1 + FSRS.factor * Math.max(0, elapsedDays) / s, FSRS.decay);
  }

  /* 给定卡片当前状态与评分 1-4，算出新的 S / D / 到期时间 */
  function nextState(prev, g, now) {
    var w = FSRS.w;
    var fresh = !prev || !prev.reps || !prev.S;
    var S0 = fresh ? 0 : prev.S;
    var D0 = fresh ? 0 : prev.D;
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
      D1 = clampD(w[7] * dEasy + (1 - w[7]) * (D0 - w[6] * (g - 3)));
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
    return {
      phase: 'learn',
      step: step,
      due: now + STEP_MIN[step] * 60000,
      S: s || (prev && prev.S) || 0.4,
      D: d || (prev && prev.D) || 7.2
    };
  }

  /* 入口：新卡/重学按学习步骤，复习卡走 FSRS */
  function schedule(prev, g, now) {
    var isNew = !prev || !prev.reps;
    var phase = isNew ? 'learn' : (prev.phase || 'review');
    var step = (typeof prev.step === 'number') ? prev.step : (isNew ? 0 : null);

    if (phase === 'learn') {
      if (typeof step !== 'number') step = STEP_MIN.length - 1;
      if (g === 1) return learnState(prev, 0, now);
      if (g === 2) return learnState(prev, step, now);
      if (g === 3) {
        if (step + 1 < STEP_MIN.length) return learnState(prev, step + 1, now);
        return { phase: 'review', step: null, due: now + 864e5, S: 1, D: clampD(prev && prev.D || 7.2) };
      }
      return { phase: 'review', step: null, due: now + 4 * 864e5, S: 4, D: clampD(prev && prev.D || 7.2) };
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
  function paintStats() {
    var learned = 0;
    for (var k in S) if (S[k] && S[k].reps) learned++;
    var total = cards.length || 1;
    var p = learned / total * 100;
    el.fill.style.width = (learned && p < 0.6 ? 0.6 : p) + '%';
    if (el.done) el.done.textContent = String(day.newDone || 0);
    if (el.goal) el.goal.textContent = String(limit === 0 ? '不限' : limit);
    if (el.due) {
      var left = queue.length ? Math.max(0, queue.length - qi - 1) : 0;
      el.due.textContent = String(left);
    }
    save(STAT_K, { learned: learned, total: cards.length, date: todayStr() });
  }

  /* ---------- 事件 ---------- */
  function bind() {
    el.card.addEventListener('click', function (e) {
      if (e.target.closest('.hintbtn')) return;
      reveal();
    });
    el.show.addEventListener('click', reveal);

    el.grades.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-g]');
      if (b) grade(Number(b.dataset.g));
    });

    if (el.snd) el.snd.addEventListener('click', play);

    if (el.limit) el.limit.addEventListener('change', function () {
      limit = Number(el.limit.value);
      save(LIM_K, limit);
      buildQueue(true);
      paintStats();
    });

    document.addEventListener('keydown', function (e) {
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
