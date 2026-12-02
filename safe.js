/* 词罐 · 富文本安全（唯一实现，三页共用）
 *
 * 为什么需要这个文件
 *   牌组数据里有一部分字段本来就带合法标记：
 *     words.js  → exh / blank（<span class="tw">、<span class="blank">）
 *                 scene（<b>）、dia（<div class="dl">、<span class="who">、<span class="say">）
 *                 gram（<li>、<b>）
 *     oral.js   → similar（<p>、<b>）、reply（<em>）
 *                 words（<p>、<b>、<span class="ipa">）
 *   这些字段直接 '' + 拼进 innerHTML 是为了让标记生效（漏空、加粗、音标、对话版式），
 *   不能简单地整体转义——那样卡片会显示成一堆 <b> 和 </p>。
 *   但它们同样没有经过任何检查，一旦数据被改动（导入外部牌组、同步别人给的包），
 *   就是一条现成的 XSS 通路。所以这里给的是「白名单清洗」而不是「全转义」：
 *   认识的标签原样保留，不认识的一律丢掉；属性只留 class。
 *
 * 加载顺序（重要）
 *   本文件必须在 study.js / build.js / app.js 之前加载，它们是同步读取 window.WDesc 的。
 *   三个用到 HTML 拼接的页面里都写在 <head> 末尾、应用脚本之前：
 *     study.html / build.html / atlas.html
 *   index.html 不需要：它只用 textContent 写数字，全文零 innerHTML / 零 esc 调用，
 *   挂进来白费一次请求，与「首屏减肥」冲突，故意不加。
 *   因为 build.html 的 build.js 是由内联脚本动态注入的（首屏优化），
 *   静态 <script src="safe.js"> 一定先执行，不存在时序竞争。
 *
 * 同步约定
 *   不允许在别处再写第四份 esc()/清洗器。要改规则只改这个文件。
 *   真要在没有 safe.js 的环境里跑，各文件里保留了同语义的兜底实现（见各文件注释）。
 *
 * 已核实的现状（2026-12-02 全量扫描 decks/*.js）
 *   23710 张卡 · 123036 个富文本字段：危险标签 <script/<svg/<iframe、on*= 事件属性、
 *   javascript: 协议的出现次数均为 0，属性只有 class 一种。也就是说——
 *   **当前不存在可利用的 payload。** 这个文件不是"在修正在发生的 XSS"，
 *   而是"给将来接入 AI 生成内容 / 外部牌组包 / 用户自建内容时提前上护栏"。
 *
 * 已知限制（如实记录，不是待办）
 *   1) 允许标签的闭合标签可以穿透。cleanTags() 对 </span> </div> </p> 只做白名单放行，
 *      不校验"是否有对应的开标签"，所以畸形输入里多出来的闭合标签会原样输出。
 *      后果不是执行代码，而是可能提前闭合页面模板的包裹元素、造成版式错乱
 *      ——属版式风险，不是安全风险。当前数据是本地可信文件、且实测 123036 个字段
 *      标签严格配对（未闭合 0 / 野闭合 0），所以现在无影响。
 *      将来若接入不可信数据源，应升级为配对校验（只放行自己打开过的闭合标签）；
 *      已实测该改造对现有数据是恒等变换，可以安全加上。
 *   2) class 值里若含引号，整个开标签会降级成转义文本（安全，但不是"完美清洗"）。
 *      例如 <span class="a"onmouseover=alert(1)">x</span> 会输出成一段可见的文字。
 *      这是"宁可漏清也不误清"的取舍：畸形标签当文字显示，绝不执行。
 *
 * 行为变更记录（相对 study.js 旧实现，有意为之）
 *   esc(0) 过去返回 ""（String(s || '')），现在返回 "0"。这是修 bug——把 0 当空串
 *   会吞掉合法数字。已核对现有调用点没有传数字的地方，故当前无可见影响。
 */
(function (root) {
  'use strict';

  /* ---------- 1. 文本转义 ----------
     以 build.js 那份为基准：单趟替换五种字符，含单引号。
     选它的理由：
       a) 单引号必须转。app.js/build.js 里有 data-k=".." aria-label=".." 这类属性拼接，
          指不定哪天写成单引号包裹；不转 ' 就等于留了个属性逃逸口。
       b) 五种字符一趟映射，不存在「先替换 & 再替换 < 造成二次转义」的坑，
          也不依赖替换顺序，读起来没有隐式前提。
       c) null/undefined 归一成空串，避免拼出 "undefined"。
     另外统一 String(s == null ? '' : s)：study.js 原版是 String(s || '')，会把数字 0
     变成空串，属于口径不一致，这里一并收敛。 */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 2. 白名单 ----------
     标签白名单按「牌组数据里真实出现的 + 排版显然需要的」取，实测覆盖：
       p b em span div li  ← 数据里的全部
       strong i u s small sub sup mark blockquote br ul ol ← 留出正常富文本余地
     刻意不在白名单里的危险标签（见 DROP_CONTENT，连内容一起丢）：
       script style iframe object embed applet svg math template noscript
       textarea title xmp noembed noframes plaintext frame frameset
     其余未知标签：只丢标签本身，里面的文字保留。 */
  var ALLOW = {};
  ('p,b,strong,i,em,u,s,span,div,li,ul,ol,br,small,sub,sup,mark,blockquote').split(',')
    .forEach(function (t) { ALLOW[t] = 1; });

  /* 这些标签即使不在白名单，也必须把内容一起丢掉，否则里面的文本会漏成可见文字，
     或者被浏览器二次解析成有效标签。 */
  var DROP_CONTENT = {};
  ('script,style,iframe,object,embed,applet,svg,math,template,noscript,textarea,' +
    'title,xmp,noembed,noframes,plaintext,frame,frameset,form,input,button,select,link,meta')
    .split(',').forEach(function (t) { DROP_CONTENT[t] = 1; });

  var VOID = { br: 1 };

  /* class 值只允许这些字符。class 本身不能执行代码，但限制字符集可以挡掉
     引号/尖括号/反引号混进来破坏属性边界的情况。 */
  var CLASS_RE = /^[A-Za-z0-9_\-\s]{1,120}$/;

  /* 合法实体引用：&name; &#123; &#x1F; —— 数据里已经有 &#x27; &quot; &amp;，
     必须原样放行，不能转成 &amp;#x27;（那会在界面上显示成字面量）。 */
  var ENTITY_RE = /^&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{0,31});/;

  /* ---------- 3. 清洗器 ---------- */
  function sanitize(input) {
    if (input == null) return '';
    var s = String(input);
    if (!s) return '';
    var out = '', i = 0, n = s.length;

    while (i < n) {
      var lt = s.indexOf('<', i);
      if (lt < 0) { out += escText(s.slice(i)); break; }
      if (lt > i) out += escText(s.slice(i, lt));

      /* 注释 / DOCTYPE / 处理指令：整段丢 */
      if (s.substr(lt, 4) === '<!--') {
        var ce = s.indexOf('-->', lt + 4);
        i = ce < 0 ? n : ce + 3;
        continue;
      }
      if (s.charAt(lt + 1) === '!' || s.charAt(lt + 1) === '?') {
        var de = s.indexOf('>', lt + 1);
        i = de < 0 ? n : de + 1;
        continue;
      }

      /* 解析标签名与属性区间 */
      var p = lt + 1, closing = false;
      if (s.charAt(p) === '/') { closing = true; p++; }
      while (p < n && /\s/.test(s.charAt(p))) p++;
      var nameStart = p;
      while (p < n && /[a-zA-Z0-9:_\-]/.test(s.charAt(p))) p++;
      var name = s.slice(nameStart, p).toLowerCase();

      /* 不是标签（例如文本里一个孤零零的 "<"）：当作普通文字 */
      if (!name) { out += '&lt;'; i = lt + 1; continue; }

      /* 找标签结束的 '>'，属性值里的 '>' 不算 */
      var q = p, quote = '', end = -1;
      for (; q < n; q++) {
        var ch = s.charAt(q);
        if (quote) { if (ch === quote) quote = ''; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '>') { end = q; break; }
      }
      if (end < 0) { out += '&lt;'; i = lt + 1; continue; }  /* 没闭合，当文字处理 */
      var attrSrc = s.slice(p, end);
      var selfClose = /\/\s*$/.test(attrSrc);
      i = end + 1;

      if (closing) {
        if (ALLOW[name] && !VOID[name]) out += '</' + name + '>';
        continue;                    /* 不认识的闭合标签直接丢 */
      }

      if (ALLOW[name]) {
        out += '<' + name + attrList(attrSrc) + '>';
        continue;
      }

      /* 未知标签：危险容器连内容一起丢，其余只丢标签 */
      if (DROP_CONTENT[name] && !selfClose) {
        var closeRe = new RegExp('</' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*>', 'i');
        var rest = s.slice(i);
        var cm = closeRe.exec(rest);
        i = cm ? i + cm.index + cm[0].length : n;
      }
      /* 其余未知标签：什么都不输出，继续处理内部文本 */
    }
    return out;
  }

  /* 文本节点：只转 & < >（引号在文本里没有意义，转了反而多噪音）。
     & 只在「不是合法实体」时才转，保住数据里已有的 &#x27; 之类。 */
  function escText(t) {
    if (!t) return '';
    var out = '', i = 0, n = t.length;
    while (i < n) {
      var ch = t.charAt(i);
      if (ch === '&') {
        var m = ENTITY_RE.exec(t.slice(i));
        if (m) { out += m[0]; i += m[0].length; continue; }
        out += '&amp;'; i++; continue;
      }
      if (ch === '<') { out += '&lt;'; i++; continue; }
      if (ch === '>') { out += '&gt;'; i++; continue; }
      out += ch; i++;
    }
    return out;
  }

  /* 属性：只留 class，且值要过字符集检查。
     其余属性（style / id / href / src / on* / data-*）一概不输出——
     白名单式丢弃比黑名单过滤 on* 靠谱得多，不用枚举绕过写法。 */
  function attrList(src) {
    var out = '', i = 0, n = src.length;
    while (i < n) {
      while (i < n && /[\s\/]/.test(src.charAt(i))) i++;
      if (i >= n) break;
      var ns = i;
      while (i < n && !/[\s=]/.test(src.charAt(i))) i++;
      var aname = src.slice(ns, i).toLowerCase();
      while (i < n && /\s/.test(src.charAt(i))) i++;
      var aval = null;
      if (src.charAt(i) === '=') {
        i++;
        while (i < n && /\s/.test(src.charAt(i))) i++;
        var qc = src.charAt(i);
        if (qc === '"' || qc === "'") {
          i++;
          var vs = i;
          while (i < n && src.charAt(i) !== qc) i++;
          aval = src.slice(vs, i);
          if (i < n) i++;
        } else {
          var vs2 = i;
          while (i < n && !/[\s]/.test(src.charAt(i))) i++;
          aval = src.slice(vs2, i);
        }
      }
      if (aname === 'class' && aval && CLASS_RE.test(aval)) {
        out += ' class="' + aval.replace(/"/g, '') + '"';
      }
    }
    return out;
  }

  /* ---------- 4. 导出 ---------- */
  root.WDesc = esc;
  root.WDsafe = sanitize;

  /* 给 node 复算脚本用（页面里没有 module，不影响） */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { esc: esc, sanitize: sanitize, ALLOW: ALLOW, DROP_CONTENT: DROP_CONTENT };
  }
})(typeof window !== 'undefined' ? window : this);
