// Text fitting: blocks keep their printed box. After fonts load, a block whose text overflows its
// box is shrunk a little (binary search on --fit), never below MIN. Scale-independent because all
// type is sized in container units, so each block is fitted once.
const MIN = 0.7;
export const report = [];

function intended(el) {
  if (el.tagName !== 'TABLE') return el.clientHeight;
  const h = parseFloat(el.style.height);
  const host = el.closest('.pg-in');
  if (!host || !isFinite(h)) return el.clientHeight;
  return (h / 100) * host.clientHeight;
}
function overflows(el) {
  const box = intended(el);
  const inner = el.querySelector(':scope > .tx') || el;
  const tall = Math.max(el.scrollHeight, el.offsetHeight, inner.scrollHeight);
  const wide = inner.scrollWidth > inner.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1;
  return tall > box + 1.5 || wide;
}

export function fitOne(el) {
  if (el.dataset.fitted) return;
  if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return; // not rendered yet
  el.style.setProperty('--fit', '1');
  if (!overflows(el)) { el.dataset.fitted = '1'; return; }
  let lo = MIN, hi = 1;
  for (let k = 0; k < 7; k++) {
    const mid = (lo + hi) / 2;
    el.style.setProperty('--fit', mid.toFixed(3));
    if (overflows(el)) hi = mid; else lo = mid;
  }
  el.style.setProperty('--fit', lo.toFixed(3));
  el.dataset.fitted = '1';
  if (lo < 0.9) report.push({ fit: +lo.toFixed(3), page: el.closest('.pg')?.id, text: (el.textContent || '').trim().slice(0, 50) });
}

/** The sizes a page settled on, so the next screen can show it right from its first frame. */
export const fitsOf = (root) => [...root.querySelectorAll('.fit')].map((el) => el.style.getPropertyValue('--fit') || '1');
export function applyFits(root, list) {
  const els = root.querySelectorAll('.fit');
  if (!Array.isArray(list) || els.length !== list.length) return false;
  els.forEach((el, i) => { el.style.setProperty('--fit', list[i]); el.dataset.fitted = '1'; });
  return true;
}
/** Forget sizes measured with stand-in fonts. */
export const unfit = (root) => root.querySelectorAll('.fit').forEach((el) => { delete el.dataset.fitted; });

export function fitAll(root) {
  if (!root) return;
  const list = root.matches?.('.fit') ? [root] : root.querySelectorAll('.fit');
  for (const el of list) fitOne(el);
}

export const fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready.catch(() => {}) : Promise.resolve();
