(function () {
  // Runs before first paint (no inline scripts are allowed by the CSP):
  // loads custom Google Fonts (the built-in defaults are self-hosted in /fonts),
  // restores the saved theme/layout and caches the custom favicon.

  // Font loader, shared with app.js. Names are restricted to letters, digits and spaces.
  window.sfLoadFonts = function (f) {
    f = f || {};
    if (f.terminal) document.documentElement.dataset.terminalFonts = '1';
    else document.documentElement.removeAttribute('data-terminal-fonts');
    var st = document.documentElement.style, ok = /^[A-Za-z0-9 ]+$/, seen = {};
    var defaults = { ui: 'Lexend', reader: 'Lexend', headings: 'Arvo', mono: 'Google Sans Code' };
    var selfHosted = { 'lexend': 1, 'arvo': 1, 'google sans code': 1 };
    var map = {
      ui: ['--font', '"Lexend", "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif'],
      reader: ['--reader-font', '"Lexend", Georgia, "Segoe UI", serif'],
      headings: ['--heading-font', '"Arvo", Georgia, "Times New Roman", serif'],
      mono: ['--mono-font', '"Google Sans Code", Consolas, "Cascadia Mono", monospace']
    };
    [].forEach.call(document.querySelectorAll('link[data-gf]'), function (l) { l.remove(); });
    Object.keys(map).forEach(function (k) {
      var raw = String(f[k] || '').trim();
      // Values equal to the built-in defaults are not written inline either, so themes
      // such as Terminal can still replace --font/--reader-font with their own stack.
      var custom = !!raw && ok.test(raw) && raw !== defaults[k];
      var n = raw && ok.test(raw) ? raw : defaults[k];
      if (custom) st.setProperty(map[k][0], '"' + n + '", ' + map[k][1]);
      else st.removeProperty(map[k][0]);
      var lower = n.toLowerCase();
      if (seen[lower]) return;
      seen[lower] = 1;
      // Lexend, Arvo and Google Sans Code are bundled locally with @font-face in styles.css.
      if (selfHosted[lower]) return;
      if (!window.sfGfPreconnect) {
        window.sfGfPreconnect = 1;
        [['https://fonts.googleapis.com', ''], ['https://fonts.gstatic.com', 'anonymous']].forEach(function (p) {
          var pc = document.createElement('link'); pc.rel = 'preconnect'; pc.href = p[0];
          if (p[1]) pc.crossOrigin = p[1];
          document.head.appendChild(pc);
        });
      }
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.dataset.gf = n;
      // Google's CSS API only accepts the exact capitalisation of a family name, so
      // accept lower-case typing too: try the name as entered, then known aliases
      // for acronym families and a title-cased version.
      var aliases = {
        'press start 2p': 'Press Start 2P', 'ibm plex sans': 'IBM Plex Sans',
        'ibm plex serif': 'IBM Plex Serif', 'ibm plex mono': 'IBM Plex Mono',
        'dm sans': 'DM Sans', 'dm serif display': 'DM Serif Display', 'dm serif text': 'DM Serif Text', 'dm mono': 'DM Mono',
        'pt sans': 'PT Sans', 'pt serif': 'PT Serif', 'pt mono': 'PT Mono', 'pt sans narrow': 'PT Sans Narrow',
        'jetbrains mono': 'JetBrains Mono',
        'playfair display sc': 'Playfair Display SC', 'vt323': 'VT323', 'dotgothic16': 'DotGothic16',
        'm plus 1': 'M PLUS 1', 'm plus 2': 'M PLUS 2', 'm plus rounded 1c': 'M PLUS Rounded 1c',
        'zcool kuaile': 'ZCOOL Kuaile', 'zcool xiaowei': 'ZCOOL XiaoWei', 'zcool qingke huangyou': 'ZCOOL QingKe HuangYou',
        'geostar fill': 'Geostar Fill', 'barlow semi condensed': 'Barlow Semi Condensed'
      };
      var titled = lower.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }).replace(/\b(\d)p\b/g, function (m, d) { return d + 'P'; });
      var cands = [];
      // Lower-case input almost certainly needs normalising; try the canonical spelling first.
      var order = n === lower ? [aliases[lower], titled, n] : [n, aliases[lower], titled];
      order.forEach(function (c) { if (c && cands.indexOf(c) < 0) cands.push(c); });
      var urls = [];
      cands.forEach(function (c) {
        var fam = c.replace(/ /g, '+');
        // Prefer regular+bold+semibold, then regular+bold, then the plain family.
        urls.push('https://fonts.googleapis.com/css2?family=' + fam + ':wght@400;600;700&display=swap');
        urls.push('https://fonts.googleapis.com/css2?family=' + fam + ':wght@400;700&display=swap');
        urls.push('https://fonts.googleapis.com/css2?family=' + fam + '&display=swap');
      });
      var ui = 0;
      l.onerror = function () {
        ui++;
        if (ui < urls.length) l.href = urls[ui];
        else l.onerror = null;
      };
      l.href = urls[0];
      document.head.appendChild(l);
    });
  };
  try { window.sfLoadFonts(JSON.parse(localStorage.getItem('sf-fonts') || '{}')); } catch (e) {}

  try {
    var th = localStorage.getItem('sf-theme') || 'dark';
    var au = String(localStorage.getItem('sf-theme-auto') || '').split(':');
    var now = new Date(), p2 = function (n) { return n < 10 ? '0' + n : '' + n; };
    var today = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
    if (au[0] === 'birthday' && au[1] === today) th = 'birthday';
    else if (au[0]) localStorage.removeItem('sf-theme-auto');
    document.documentElement.dataset.theme = th;
    var L = JSON.parse(localStorage.getItem('sf-layout') || '{}'), s = document.documentElement.style;
    if (L.sb) s.setProperty('--sb-w', L.sb + 'px');
    if (L.list) s.setProperty('--list-w', L.list + 'px');
    if (L.font) s.setProperty('--reader-size', L.font + 'px');
    if (L.width) s.setProperty('--reader-max', L.width);
    if (L.collapsed) document.documentElement.classList.add('sb-collapsed');
    if (L.density) document.documentElement.dataset.density = L.density;
    if (L.thumbs === false) document.documentElement.classList.add('no-thumbs');
    if (L.mode === 'cards') document.documentElement.classList.add('cards-view');
    // Custom favicon (cached from the last visit) or the favicon for the active colour theme,
    // applied before first paint so the browser tab never flashes the previous theme's icon.
    var favThemes = {
      light: 1, dark: 1, brown: 1, midnight: 1, forest: 1, ocean: 1, purple: 1, rose: 1, sepia: 1,
      terminal: 1, crimson: 1, nord: 1, sage: 1, lavender: 1, sky: 1, solar: 1, catalonian: 1,
      falcon: 1, newblack: 1, amoled: 1, christmas: 1, birthday: 1, buzz: 1, england: 1
    };
    var B = JSON.parse(localStorage.getItem('sf-branding') || '{}');
    var favHref = B.favicon || ('/icons/favicon-' + (favThemes[th] ? th : 'classic') + '.svg?v=20261223s');
    var favLink = document.getElementById('favicon');
    if (favLink && favLink.getAttribute('href') !== favHref) {
      // Replacing the link (rather than only changing href) makes every browser refresh the tab icon.
      var newFav = favLink.cloneNode(false);
      newFav.setAttribute('href', favHref);
      favLink.parentNode.replaceChild(newFav, favLink);
    }
    // Installable web app icon: an explicit choice from Settings, otherwise the active theme.
    var chosenIcon = localStorage.getItem('sf-app-icon') || '';
    var appIcon = (chosenIcon === 'classic' || favThemes[chosenIcon]) ? chosenIcon : (favThemes[th] ? th : 'classic');
    var manifestLink = document.getElementById('manifestLink');
    if (manifestLink) manifestLink.setAttribute('href', '/manifest.webmanifest?icon=' + appIcon + '&v=20261223j');
    var AN = localStorage.getItem('sf-appname');
    if (AN) document.title = AN;
  } catch (e) {}
})();
