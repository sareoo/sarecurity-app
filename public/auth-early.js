(function () {
  // Early theme/branding restore for the sign-in and account pages (external file for CSP).
  try {
    var th = localStorage.getItem('sf-theme') || 'dark';
    var au = String(localStorage.getItem('sf-theme-auto') || '').split(':');
    var now = new Date(), p2 = function (n) { return n < 10 ? '0' + n : '' + n; };
    var today = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
    if (au[0] === 'birthday' && au[1] === today) th = 'birthday';
    else if (au[0]) localStorage.removeItem('sf-theme-auto');
    document.documentElement.dataset.theme = th;
    var N = localStorage.getItem('sf-appname');
    var page = document.currentScript && document.currentScript.dataset.page;
    if (N && page === 'login') document.title = 'Sign in \u00b7 ' + N;
    var B = JSON.parse(localStorage.getItem('sf-branding') || '{}');
    if (B.favicon) document.getElementById('favicon').href = B.favicon;
  } catch (e) {}
})();
