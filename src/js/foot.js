// The footer drawing only moves while it is on screen and motion is wanted.
const foot = document.querySelector('.foot');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
if (foot) {
  const svg = foot.querySelector('.ft-art svg');
  let seen = false;
  const apply = () => { const run = seen && !reduce.matches; foot.classList.toggle('still', !run); run ? svg.unpauseAnimations?.() : svg.pauseAnimations?.(); };
  reduce.addEventListener?.('change', apply);
  new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; apply(); }).observe(foot);
  apply();
}

// The credit: point at it and Nate's window opens, playing from the moment his name lands on the sill.
const by = foot?.querySelector('.ft-by');
if (by && matchMedia('(hover: hover)').matches) {
  const cv = by.querySelector('canvas'), cx = cv.getContext('2d');
  const { w, h, n, cols, loop, ms } = { w: cv.width, h: cv.height, n: +cv.dataset.n, cols: +cv.dataset.cols, loop: +cv.dataset.loop, ms: +cv.dataset.ms };
  const sheet = new Image();
  let raf = 0, t0 = 0, last = -1, open = false;
  const frame = (i) => { if (i === last) return; last = i; cx.drawImage(sheet, (i % cols) * w, Math.floor(i / cols) * h, w, h, 0, 0, w, h); };
  const tick = (t) => { if (!t0) t0 = t; const i = Math.floor((t - t0) / ms); frame(i < n ? i : loop + (i - n) % (n - loop)); raf = requestAnimationFrame(tick); };
  const show = async () => {
    if (open) return; open = true;
    if (!sheet.src) sheet.src = cv.dataset.src;
    try { await sheet.decode(); } catch { open = false; return; }
    if (!open) return;
    cancelAnimationFrame(raf); t0 = 0; last = -1;
    if (reduce.matches) frame(n - 1); else { frame(0); raf = requestAnimationFrame(tick); }
    by.classList.add('open');
  };
  const hide = () => { if (by.matches(':hover') || by.matches(':focus-within:has(:focus-visible)')) return; open = false; by.classList.remove('open'); setTimeout(() => { if (!open) cancelAnimationFrame(raf); }, 260); };
  const a = by.querySelector('a');
  a.addEventListener('pointerenter', show); by.addEventListener('pointerleave', hide);
  a.addEventListener('focus', () => { if (a.matches(':focus-visible')) show(); }); a.addEventListener('blur', hide);
  new IntersectionObserver((e, o) => { if (e.some((x) => x.isIntersecting)) { sheet.src = cv.dataset.src; o.disconnect(); } }).observe(by);
}
