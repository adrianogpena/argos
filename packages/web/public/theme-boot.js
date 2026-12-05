try {
  var t = localStorage.getItem('argos.theme');
  document.documentElement.dataset.theme = t === 'light' || t === 'auto' || t === 'dark' ? t : 'dark';
} catch (e) {}
