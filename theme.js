/* 词罐 · 深浅色切换（先执行，避免闪白） */
(function () {
  var K = 'wd.theme';
  var root = document.documentElement;

  function systemDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function apply(mode) {
    var dark = mode === 'dark' || (mode !== 'light' && systemDark());
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.style.colorScheme = dark ? 'dark' : 'light';
    var b = document.getElementById('themeBtn');
    if (b) {
      b.classList.toggle('is-dark', dark);
      b.setAttribute('aria-label', dark ? '切到浅色模式' : '切到深色模式');
      b.setAttribute('title', dark ? '切到浅色模式' : '切到深色模式');
    }
  }

  var saved = null;
  try { saved = localStorage.getItem(K); } catch (e) { }
  apply(saved || 'auto');

  document.addEventListener('DOMContentLoaded', function () {
    apply(saved || 'auto');          // 按钮这时才在，补一次图标状态
    var b = document.getElementById('themeBtn');
    if (!b) return;
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var dark = root.getAttribute('data-theme') === 'dark';
      var next = dark ? 'light' : 'dark';
      try { localStorage.setItem(K, next); } catch (e2) { }
      saved = next;
      apply(next);
    });
  });
})();
