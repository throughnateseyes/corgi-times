// The footer drawing only moves while it is on screen and motion is wanted.
const foot = document.querySelector('.foot');
if (foot) {
  const svg = foot.querySelector('svg'), btn = foot.querySelector('.motion-btn'), reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let seen = false;
  const off = () => { try { return localStorage.getItem('corgi-times:motion') === 'off'; } catch { return false; } };
  const apply = () => { const run = seen && !reduce.matches && !off(); foot.classList.toggle('still', !run); run ? svg.unpauseAnimations?.() : svg.pauseAnimations?.(); };
  btn?.addEventListener('click', () => setTimeout(apply, 0));
  reduce.addEventListener?.('change', apply);
  new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; apply(); }).observe(foot);
  apply();
}
