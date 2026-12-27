// Runs before the page draws, so the right colors are there from the first moment.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  window.applyTheme = () => {
    let want = 'auto'; try { want = JSON.parse(localStorage.getItem('hc.theme')) || 'auto'; } catch { /* storage unavailable */ }
    const t = want === 'auto' ? (dark.matches ? 'dark' : 'light') : want;
    document.documentElement.dataset.theme = t; document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#19181b' : '#eef2f8');
  };
  applyTheme(); dark.addEventListener('change', applyTheme);
})();
