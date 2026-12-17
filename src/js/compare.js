// Dev-only: rendered page beside its scan, with an overlay slider, boxes and live font swaps per role.
import { fitAll, fontsReady, report } from './fit.js';
import { skin } from './texture.js';

const data = JSON.parse(document.getElementById('c-data').textContent);
const $ = (s) => document.querySelector(s);
const sel = { issue: $('#c-issue'), page: $('#c-page'), mode: $('#c-mode'), slider: $('#c-slider'), boxes: $('#c-boxes'), tex: $('#c-tex'), zoom: $('#c-zoom') };
const main = $('#c-main');
const cache = new Map();
const q = new URLSearchParams(location.search);
if (q.get('issue')) sel.issue.value = q.get('issue');

const ROLE_VAR = { display: '--f-display', poster: '--f-poster', script: '--f-script', sans: '--f-sans', serif: '--f-serif', spur: '--f-spur', blackletter: '--f-black', wide: '--f-wide' };
const fontsBox = $('#c-fonts');
for (const [role, list] of Object.entries(data.candidates)) {
  const cur = data.fonts[role]?.family;
  const l = document.createElement('label');
  l.innerHTML = `${role} <select data-role="${role}">${list.map((f) => `<option${f === cur ? ' selected' : ''}>${f}</option>`).join('')}</select>`;
  fontsBox.append(l);
}
const loaded = new Set();
fontsBox.addEventListener('change', (e) => {
  const role = e.target.dataset.role, fam = e.target.value;
  if (!loaded.has(fam)) {
    loaded.add(fam);
    const ln = document.createElement('link');
    ln.rel = 'stylesheet';
    ln.href = `https://fonts.googleapis.com/css2?family=${fam.replace(/ /g, '+')}:ital,wght@0,400;0,700;1,400&display=swap`;
    document.head.append(ln);
  }
  document.documentElement.style.setProperty(ROLE_VAR[role], `'${fam}', serif`);
  setTimeout(refit, 600);
});

function pagesFor() { return data.issues.find((i) => i.id === sel.issue.value)?.pages || []; }
function fillPages() {
  const ps = pagesFor();
  sel.page.innerHTML = ps.map((p) => `<option value="${p.n}">${p.n}: ${p.name || ''}</option>`).join('');
  if (q.get('page')) sel.page.value = q.get('page');
}
async function pageHtml(issue, n) {
  const key = issue.url;
  if (!cache.has(key)) cache.set(key, fetch(issue.url + 'index.html').then((r) => r.text()).then((t) => new DOMParser().parseFromString(t, 'text/html')));
  const doc = await cache.get(key);
  return doc.getElementById('p' + n);
}
function refit() {
  for (const el of main.querySelectorAll('.fit')) { delete el.dataset.fitted; el.style.removeProperty('--fit'); }
  report.length = 0;
  fitAll(main);
  for (const el of main.querySelectorAll('.fit')) { const f = el.style.getPropertyValue('--fit'); if (f && +f < 1) el.dataset.fitv = f; }
}
async function show() {
  const issue = data.issues.find((i) => i.id === sel.issue.value);
  const n = +sel.page.value;
  const p = issue.pages.find((x) => x.n === n);
  const pg = await pageHtml(issue, n);
  history.replaceState(null, '', `?issue=${issue.id}&page=${n}`);
  main.innerHTML = '';
  main.style.setProperty('--cw', sel.zoom.value + 'px');
  const mode = sel.mode.value;
  const ed = issue.id.split('-')[0];
  document.body.style.setProperty('--paper', ed === 'london' ? '#fbe9dd' : '#fafaf5');
  const mk = (cls, label) => { const d = document.createElement('div'); d.className = 'cmp-pane ' + cls; d.innerHTML = `<span class="lbl">${label}</span>`; main.append(d); return d; };
  const scanImg = () => `<img class="scanimg" src="${p.scan}" alt="">`;
  const clone = () => { const c = document.importNode(pg, true); c.insertAdjacentHTML('beforeend', '<div class="sheet-skin grain"></div>'); return c; };
  if (mode === 'side') {
    mk('', 'rendered').append(clone());
    mk('', 'scan').insertAdjacentHTML('beforeend', scanImg());
  } else {
    const d = mk(mode === 'diff' ? 'cmp-diff' : 'cmp-over', mode === 'diff' ? 'difference (white = mismatch)' : 'scan left of the line, rendered right');
    d.insertAdjacentHTML('beforeend', scanImg());
    d.append(clone());
    d.style.setProperty('--cut', sel.slider.value + '%');
  }
  main.classList.toggle('cmp-boxes', sel.boxes.checked);
  main.classList.toggle('cmp-notex', !sel.tex.checked);
  const w = +sel.zoom.value;
  skin(w, w / 0.7071);
  await fontsReady;
  refit();
}
sel.issue.addEventListener('change', () => { q.delete('page'); fillPages(); show(); });
for (const k of ['page', 'mode', 'boxes', 'tex', 'zoom']) sel[k].addEventListener('change', show);
sel.slider.addEventListener('input', () => main.querySelector('.cmp-over,.cmp-diff')?.style.setProperty('--cut', sel.slider.value + '%'));
fillPages();
show();
window.__fit = report;
