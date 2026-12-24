(function () {
  try {
    var N = localStorage.getItem('sf-appname');
    if (N) document.getElementById('brandName').textContent = N;
  } catch (e) {}
})();
