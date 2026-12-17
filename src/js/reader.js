// The reader: a loose newspaper. Open spread, wave turn, zoom into a story, loose inserts, text only.
// The front page opens the paper (stand.js); this page starts from exactly where that motion ends.
import * as tex from './texture.js';
import { sheetIn } from './sheet.js';
import { fitAll, applyFits, unfit } from './fit.js';
import { initPuzzles, syncValues } from './puzzles.js';

const $ = (s, r = document) => r.querySelector(s);
const article = $('article.issue');
if (article) boot();

function boot() {
  const body = document.body;
  const A = 0.7071;                // sheet aspect: every page is the same physical size
  const N = 18;                    // strips in the turning sheet
  const LAG = 0.26;                // how far the fold edge trails the free edge
  // dev: ?motion=reduce forces the reduced-motion path for testing
  const reduce = /[?&]motion=reduce/.test(location.search) ? { matches: true } : matchMedia('(prefers-reduced-motion: reduce)');
  const small = matchMedia('(max-width: 760px)');
  const INS = { 'insert-card': 0.88, 'insert-slip': 0.8, 'insert-pullout': 0.94 };
  const edName = article.dataset.edname, number = article.dataset.number, issueId = article.dataset.issue;

  // ------------------------------------------------------------ pages and spreads
  const pages = [...article.querySelectorAll(':scope > .pg')];
  // ids move to data-pid so #p4 never scrolls the desk; deep links are handled below
  for (const p of pages) { p.dataset.pid = p.id; p.removeAttribute('id'); }
  const total = pages.length;
  const seq = pages.slice();
  if (seq.length % 2 === 1) {      // odd count: the last sheet's back is plain paper, nothing added
    const blank = document.createElement('section');
    blank.className = 'pg pg-blank sheet-full';
    blank.dataset.sheet = 'full';
    blank.setAttribute('aria-label', 'Back of the last sheet, unprinted');
    blank.innerHTML = '<div class="pg-in" style="--W:1414;--H:2000;--ar:1414/2000"></div>';
    article.append(blank);
    seq.push(blank);
  }
  const spreadsDouble = [{ l: null, r: seq[0] }];
  for (let i = 1; i < seq.length; i += 2) spreadsDouble.push({ l: seq[i], r: seq[i + 1] || null });
  const spreadsSingle = pages.map((p) => ({ l: null, r: p }));
  const nOf = (p) => (p && p.dataset.n ? +p.dataset.n : null);
  const isInsert = (p) => !!p && /^insert-/.test(p.dataset.sheet || '');

  // ------------------------------------------------------------ DOM scaffold
  const wrap = $('.issue-wrap');
  const desk = document.createElement('div');
  desk.className = 'desk';
  desk.innerHTML = `
    <div class="zoomer"><div class="book">
      <div class="edges edges-l"></div><div class="edges edges-r"></div>
      <div class="leaf leaf-l"><div class="paper"></div></div>
      <div class="leaf leaf-r"><div class="paper"></div></div>
      <div class="valley" aria-hidden="true"></div>
      <div class="cast r" aria-hidden="true"></div><div class="cast l" aria-hidden="true"></div>
      <div class="ins-wrap l"></div><div class="ins-wrap r"></div>
      <div class="turner" aria-hidden="true" inert></div>
      <button class="grab grab-l" type="button" aria-label="Previous pages"></button>
      <button class="grab grab-r" type="button" aria-label="Next pages"></button>
    </div></div>
    <p class="turn-live" aria-live="polite"></p>`;
  wrap.append(desk);
  // Pages that are not on show wait here, laid out but unseen. Their fonts load and their type is
  // sized before they are ever turned to, so nothing on a page changes while or after it turns.
  const bench = document.createElement('div');
  bench.className = 'bench'; bench.setAttribute('aria-hidden', 'true');
  desk.append(bench);
  let typeReady = false;
  // opened from the front page: the cover arrives already sized
  let carried = null;
  try { const c = JSON.parse(sessionStorage.getItem('corgi-times:fits') || 'null'); if (c && c.at === location.pathname && applyFits(seq[0], c.list)) carried = seq[0]; } catch {}
  const zoomer = $('.zoomer', desk), book = $('.book', desk), turner = $('.turner', desk);
  const leaf = { l: $('.leaf-l', desk), r: $('.leaf-r', desk) };
  const paperOf = { l: $('.leaf-l .paper', desk), r: $('.leaf-r .paper', desk) };
  const insWrap = { l: $('.ins-wrap.l', desk), r: $('.ins-wrap.r', desk) };
  const edges = { l: $('.edges-l', desk), r: $('.edges-r', desk) };
  const cast = { r: $('.cast.r', desk), l: $('.cast.l', desk) };
  const grab = { l: $('.grab-l', desk), r: $('.grab-r', desk) };
  const live = $('.turn-live', desk);
  const foLine = $('.fo-line');
  const viewBtns = [...document.querySelectorAll('[data-view]')], zoomBtn = $('.fo-zoom'), soundBtn = $('.fo-sound');

  let mode = 'spread';   // 'spread' | 'single' (phone, printed) | 'flow' (phone, column)
  let spreads = spreadsDouble;
  let k = 0;             // current spread
  let pw = 400, ph = 566;
  let busy = false;
  let view = 'pages';    // what the reader asked for: 'pages' | 'read' (phone column) | 'text'

  // ------------------------------------------------------------ layout
  function layout() {
    const r = desk.getBoundingClientRect();
    const g = sheetIn(r.width, r.height, mode === 'single');
    pw = g.pw; ph = g.ph;
    for (const el of [book, bench]) { el.style.setProperty('--pw', pw + 'px'); el.style.setProperty('--ph', ph + 'px'); }
    book.style.width = g.bw + 'px';
    book.style.height = ph + 'px';
    book.style.left = g.left + 'px';
    book.style.top = g.top + 'px';
    resetZoom(false);
    layout.size = r.width + 'x' + r.height;
    tex.skin(pw, ph, pw * 0.9, ph * 0.9, k % 5)?.then?.(() => document.documentElement.classList.add('skinned'));
  }
  const offsetFor = (s) => (mode === 'single' ? 0 : !s.l && s.r ? -pw / 2 : s.l && !s.r ? pw / 2 : 0);
  function setOffset(x, animate = true) {
    book.classList.toggle('no-tr', !animate);
    book.style.transform = `translate3d(${x}px,0,0)`;
    book._x = x;
  }

  // ------------------------------------------------------------ texture helpers
  // each sheet has its own creases: five variants, the same one on both halves of a spread
  const skins = (side = 'ins', v = 0) => `<div class="sheet-skin relief" style="background-image:${side === 'ins' ? 'var(--relief-ins)' : `var(--relief-${side}-${v % 5}, var(--relief-${side}-0, var(--relief-${side})))`}"></div><div class="sheet-skin grain"></div>`;

  // ------------------------------------------------------------ edges: thickness moves right to left as you read
  function paintEdges(kl, kr = kl) {
    const sheets = Math.ceil(seq.length / 2);
    const read = Math.min(sheets, kl), left = Math.max(0, sheets - kr);
    const sh = (n, dir) => {
      const out = [];
      for (let i = 1; i <= Math.min(3, n); i++) {
        const jx = ((i * 7) % 3) * 0.7, jy = ((i * 5) % 3) * 0.6;
        const x = dir * (i * 3.4 + jx), y = i * 2.8 + jy;
        out.push(`${x.toFixed(1)}px ${y.toFixed(1)}px 0 -0.2px ${i % 2 ? '#e6e5de' : 'var(--paper)'}`, `${x.toFixed(1)}px ${(y + .6).toFixed(1)}px 0 0 rgba(0,0,0,${0.05 + i * 0.012})`);
      }
      return out.join(',');
    };
    // a folded paper always has sheets under both halves once opened; their count moves right to left as you read
    const nr = mode === 'single' ? 0 : left < 1 ? 0 : Math.max(kr > 0 ? 1 : 0, Math.min(3, left - 1)), nl = mode === 'single' || kl < 1 ? 0 : Math.max(kl < sheets ? 1 : 0, Math.min(3, read - 1));
    edges.r.style.boxShadow = nr ? sh(nr, 1) : 'none';
    edges.l.style.boxShadow = nl ? sh(nl, -1) : 'none';
    edges.r.style.background = nr ? 'var(--paper)' : 'transparent';
    edges.l.style.background = nl ? 'var(--paper)' : 'transparent';
  }

  // ------------------------------------------------------------ placing a spread at rest
  function placePage(side, page, v = k) {
    const lf = leaf[side], pp = paperOf[side];
    pp.textContent = '';
    insWrap[side].textContent = '';
    lf.classList.toggle('has-page', !!page);
    lf.classList.toggle('empty', !page);
    if (!page) return;
    if (isInsert(page)) {
      // base: plain paper under the loose insert
      pp.innerHTML = skins(side, v);
      placeInsert(side, page);
      return;
    }
    pp.append(page);
    pp.insertAdjacentHTML('beforeend', skins(side, v));
  }
  function releasePage(page) { if (page) bench.append(page); }
  function placeInsert(side, page) {
    const f = INS[page.dataset.sheet] || 0.9;
    const el = document.createElement('div');
    el.className = 'insert';
    const iw = Math.round(pw * f), ih = Math.round(ph * f);
    el.style.width = iw + 'px'; el.style.height = ih + 'px';
    const n = nOf(page) || 1;
    const rot = ((((n * 37) % 11) - 5) * 0.16).toFixed(2);
    const toward = (pw - iw) * 0.22;
    const x = side === 'r' ? (pw - iw) / 2 - toward : 80 + (pw - iw) / 2 + toward;
    const y = 60 + (ph - ih) / 2 + ((n * 13) % 7) - 3;
    el._rest = { x, y, rot };
    el._tuck = { x: side === 'r' ? x - iw * 0.92 : x + iw * 0.92, y: y + 6, rot: 0 };
    el._drag = { dx: 0, dy: 0 };
    const pp = document.createElement('div');
    pp.className = 'paper';
    pp.style.cssText = 'position:absolute;inset:0;';
    pp.append(page);
    pp.insertAdjacentHTML('beforeend', skins());
    el.append(pp);
    insWrap[side].append(el);
    setInsert(el, 'tuck', false);
    enableInsertDrag(el, side);
    return el;
  }
  function setInsert(el, where, animate = true) {
    const p = where === 'rest' ? el._rest : el._tuck;
    const d = where === 'rest' ? el._drag : { dx: 0, dy: 0 };
    el.style.transition = animate ? '' : 'none';
    el.style.transform = `translate3d(${(p.x + d.dx).toFixed(1)}px,${(p.y + d.dy).toFixed(1)}px,0) rotate(${p.rot}deg)`;
    el.style.opacity = where === 'rest' ? '1' : '0';
    if (!animate) el.getBoundingClientRect();
  }
  function slipOut(delay = 60) {
    const els = desk.querySelectorAll('.insert');
    if (!els.length) return;
    if (reduce.matches) { els.forEach((e) => setInsert(e, 'rest', false)); return; }
    setTimeout(() => els.forEach((e, i) => setTimeout(() => setInsert(e, 'rest', true), i * 90)), delay);
  }
  function tuckIn() {
    const els = [...desk.querySelectorAll('.insert')];
    els.forEach((e) => setInsert(e, 'tuck', !reduce.matches));
    return els.length && !reduce.matches ? 240 : 0;
  }
  function enableInsertDrag(el, side) {
    let st = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('input,button,canvas,table.ws,.pz-tools,a')) return;
      if (Z.s > 1 || pts.size) return;
      st = { x: e.clientX, y: e.clientY, dx: el._drag.dx, dy: el._drag.dy, moved: false, id: e.pointerId };
      e.stopPropagation();
    });
    el.addEventListener('pointermove', (e) => {
      if (!st) return;
      const dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!st.moved && Math.hypot(dx, dy) < 6) return;
      if (!st.moved) { st.moved = true; el.classList.add('dragging'); el.setPointerCapture(st.id); }
      const lim = pw * 0.7;
      el._drag.dx = Math.max(-lim, Math.min(lim, st.dx + dx));
      el._drag.dy = Math.max(-ph * 0.25, Math.min(ph * 0.25, st.dy + dy));
      setInsert(el, 'rest', false);
    });
    const up = () => { if (!st) return; if (st.moved) { el.classList.remove('dragging'); el._justDragged = true; setTimeout(() => (el._justDragged = false), 50); } st = null; };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  function visiblePages() { const s = spreads[k]; return [s.l, s.r].filter(Boolean); }

  function render(animateInserts = true) {
    const s = spreads[k];
    for (const p of [...desk.querySelectorAll('.pg')]) if (!p.closest('.turner')) releasePage(p);
    placePage('l', mode === 'single' ? null : s.l);
    placePage('r', s.r);
    if (mode === 'single') leaf.l.classList.add('empty');
    book.classList.toggle('single', mode !== 'single' && (!s.l || !s.r));
    setOffset(offsetFor(s), false);
    paintEdges(k);
    grab.l.hidden = k === 0;
    grab.r.hidden = k >= spreads.length - 1;
    const nums = [s.l, s.r].map(nOf).filter(Boolean);
    const blankBack = s.l && s.l.classList.contains('pg-blank');
    let pagesTxt = nums.length === 2 ? `pages ${nums[0]} and ${nums[1]} of ${total}` : nums.length ? `page ${nums[0]} of ${total}` : `back page, ${total} pages`;
    if (blankBack) pagesTxt = `back of page ${total}, unprinted`;
    if (foLine) foLine.innerHTML = `<b>No. ${number}</b> <span class="fo-ed">${edName}</span> <span class="fo-page">${pagesTxt[0].toUpperCase() + pagesTxt.slice(1)}</span>`;
    grab.r.setAttribute('aria-label', k < spreads.length - 1 ? `Turn to ${pageLabel(spreads[k + 1])}` : 'Last page');
    grab.l.setAttribute('aria-label', k > 0 ? `Back to ${pageLabel(spreads[k - 1])}` : 'Front page');
    const first = nums[0] || total;
    if (location.hash !== `#p${first}`) history.replaceState(null, '', `#p${first}`);
    for (const p of visiblePages()) { fitAll(p); initPuzzles(p); makeStoriesFocusable(p); }
    if (animateInserts) slipOut(); else desk.querySelectorAll('.insert').forEach((e) => setInsert(e, 'rest', false));
  }
  const pageLabel = (s) => { const n = [s.l, s.r].map(nOf).filter(Boolean); return n.length === 2 ? `pages ${n[0]} and ${n[1]}` : n.length ? `page ${n[0]}` : 'the back page'; };

  // ------------------------------------------------------------ the wave turn (state D)
  const smooth = (p) => p * p * (3 - 2 * p);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  /** strip angles for global progress t (0: flat on the right, 1: flat on the left) */
  function angles(t, dir, flutter = 0) {
    const out = new Array(N);
    for (let i = 0; i < N; i++) {
      const c = (i + 0.5) / N;
      const d = dir > 0 ? LAG * (1 - c) : LAG * c;
      const p = clamp01((t - d) / (1 - LAG));
      let th = Math.PI * smooth(p);
      if (flutter) th += (dir > 0 ? -1 : 1) * flutter * c * c;
      out[i] = th;
    }
    return out;
  }
  function edgeX(t, dir) { const th = angles(t, dir); let x = 0; for (const a of th) x += Math.cos(a); return (x / N) * pw; }

  function cloneSlice(page, x0, x1) {
    const c = page.cloneNode(true);
    c.removeAttribute('id');
    c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
    c.querySelectorAll('.pz-tools').forEach((g) => g.remove());
    const [W, H] = (page.dataset.size || '1414 2000').split(' ').map(Number);
    const inW = Math.min(pw, (ph * W) / H), off = (pw - inW) / 2;
    for (const b of c.querySelectorAll('.pg-in > .b')) {
      const [a, z] = (b.dataset.x || '0 1').split(' ').map(Number);
      const xa = off + a * inW, xz = off + z * inW;
      if (xz < x0 - 2 || xa > x1 + 2) b.remove();
    }
    return c;
  }
  function makeFace(page, side, offset, sw, v) {
    const f = document.createElement('div');
    f.className = `face ${side}`;
    if (page && !isInsert(page) && !page.classList.contains('pg-blank')) {
      const c = cloneSlice(page, offset, offset + sw);
      c.style.left = -offset + 'px';
      f.append(c);
    }
    const sk = document.createElement('div');
    sk.innerHTML = skins(side === 'front' ? 'r' : 'l', v);
    for (const s of [...sk.children]) {
      s.style.left = -offset + 'px'; s.style.width = pw + 'px'; s.style.right = 'auto';
      s.style.backgroundPosition = s.classList.contains('grain') ? `${-offset}px 0` : '';
      f.append(s);
    }
    f.insertAdjacentHTML('beforeend', '<div class="shade"></div><div class="lite"></div>');
    return f;
  }
  function buildSheet(front, back, vf, vb) {
    turner.textContent = '';
    syncValues(bench); for (const p of desk.querySelectorAll('.leaf .pg')) syncValues(p);
    const sw = pw / N, ov = 10;
    const strips = [];
    for (let i = 0; i < N; i++) {
      const s = document.createElement('div');
      s.className = 'strip';
      s.style.width = (sw + (i < N - 1 ? ov : 0)) + 'px';
      const fo = i * sw;
      const bo = pw - (i + 1) * sw - (i < N - 1 ? ov : 0);
      const ff = makeFace(front, 'front', fo, sw + ov, vf);
      const bf = makeFace(back, 'back', Math.max(0, bo), sw + ov, vb);
      s.append(ff, bf);
      turner.append(s);
      strips.push({ el: s, fs: ff.querySelector('.shade'), fl: ff.querySelector('.lite'), bs: bf.querySelector('.shade'), bl: bf.querySelector('.lite') });
    }
    return strips;
  }
  const LX = -0.45, LZ = 0.893; // light from the upper left
  function pose(sheet, t, flutter = 0) {
    const { strips, dir, g } = sheet;
    const th = angles(t, dir, flutter);
    const sw = pw / N;
    let x = 0, z = 0, lift = 0;
    // shading is continuous: each strip blends from its left boundary value to its right one
    const fdAt = (a) => -LX * Math.sin(a) + LZ * Math.cos(a);
    const bAng = new Array(N + 1);
    for (let j = 0; j <= N; j++) bAng[j] = j === 0 ? th[0] : j === N ? th[N - 1] : (th[j - 1] + th[j]) / 2;
    const fsh = bAng.map((a) => Math.max(0, (LZ - fdAt(a)) * 0.34)), fli = bAng.map((a) => Math.max(0, (fdAt(a) - LZ) * 0.9));
    const bsh = bAng.map((a) => Math.max(0, (LZ + fdAt(a)) * 0.3)), bli = bAng.map((a) => Math.max(0, (-fdAt(a) - LZ) * 0.9));
    const grad = (c, a0, a1) => `linear-gradient(90deg, rgba(${c},${a0.toFixed(3)}), rgba(${c},${a1.toFixed(3)}))`;
    for (let i = 0; i < N; i++) {
      const a = th[i], c = (i + 0.5) / N;
      const tw = g * 10 * Math.sin(a) * (0.5 + c * 0.8);          // grabbed corner lifts more: a broad diagonal bend
      const s = strips[i];
      s.el.style.transform = `translate3d(${x.toFixed(2)}px,0,${z.toFixed(2)}px) rotateY(${(-a * 180 / Math.PI).toFixed(3)}deg) rotateX(${tw.toFixed(3)}deg)`;
      s.fs.style.background = grad('20,18,12', fsh[i], fsh[i + 1]);
      s.fl.style.background = grad('255,255,250', fli[i], fli[i + 1]);
      // the back face is mirrored: its left edge is the strip's right edge
      s.bs.style.background = grad('20,18,12', bsh[i + 1], bsh[i]);
      s.bl.style.background = grad('255,255,250', bli[i + 1], bli[i]);
      x += Math.cos(a) * sw; z += Math.sin(a) * sw;
      lift = Math.max(lift, z);
    }
    // the moving sheet's shadow on the page below, growing with lift
    const lf = Math.min(1, lift / (pw * 0.55));
    const ex = x; // free edge x relative to gutter
    if (ex >= 0) {
      cast.r.style.opacity = (lf * 0.9).toFixed(3);
      cast.r.style.transform = `translate3d(${(pw + ex - pw * 0.9 + lift * 0.12).toFixed(1)}px,0,0)`;
      cast.l.style.opacity = '0';
    } else {
      cast.l.style.opacity = (lf * 0.9).toFixed(3);
      cast.l.style.transform = `translate3d(${(pw + ex - lift * 0.12).toFixed(1)}px,0,0)`;
      cast.r.style.opacity = '0';
    }
    // book recentres between single-page and spread views
    const u = dir > 0 ? t : 1 - t;
    setOffset(sheet.off0 + (sheet.off1 - sheet.off0) * smooth(clamp01(u)), false);
    sheet.t = t;
  }

  function beginTurn(dir, g = 0.6) {
    if (busy || Z.s > 1) return null;
    const to = k + dir;
    if (to < 0 || to >= spreads.length) return null;
    busy = true;
    const from = spreads[k], next = spreads[to];
    tuckIn();
    desk.querySelectorAll('.insert').forEach((e) => (e.style.transition = 'none', e.style.opacity = '0'));
    for (const lfk of ['l', 'r']) leaf[lfk].classList.remove('hint', 'press');
    let front, back;
    // keep what stays visible, swap in what will be revealed under the moving sheet
    const keep = [];
    if (dir > 0) { front = from.r; back = next.l; keep.push(['l', from.l, k], ['r', next.r, to]); }
    else { front = next.r; back = from.l; keep.push(['l', next.l, to], ['r', from.r, k]); }
    for (const p of [...desk.querySelectorAll('.leaf .pg')]) releasePage(p);
    const strips = buildSheet(front, back, dir > 0 ? k : to, dir > 0 ? to : k);
    for (const [side, p, v] of keep) placePage(side, p, v);
    // the stack the sheet leaves changes at once, the one it lands on changes when it lands:
    // turning back to the front page leaves nothing on the left
    if (dir > 0) paintEdges(k, to); else paintEdges(to, k);
    desk.querySelectorAll('.insert').forEach((e) => setInsert(e, 'tuck', false));
    book.classList.remove('single');
    const sheet = { dir, to, strips, g, off0: offsetFor(from), off1: offsetFor(next), t: dir > 0 ? 0 : 1 };
    pose(sheet, sheet.t);
    rustle(dir);
    return sheet;
  }
  function endTurn(sheet, complete) {
    turner.textContent = '';
    cast.r.style.opacity = cast.l.style.opacity = '0';
    if (complete) k = sheet.to;
    busy = false;
    render(true);
    if (complete) live.textContent = `Now showing ${pageLabel(spreads[k])}.`;
    runPending();
  }
  let pending = null;
  function runPending() { if (pending == null) return; const t = pending; pending = null; if (t !== k) setTimeout(() => go(t), 0); }
  // State never waits on animation frames: a hidden or throttled tab still lands on the end state.
  function nextFrame(cb) { let done = false; const f = () => { if (done) return; done = true; cb(performance.now()); }; requestAnimationFrame(f); setTimeout(f, 40); }
  function settled(a) {
    const tm = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
    const ms = (+tm.duration || 0) + (+tm.delay || 0);
    if (document.hidden) { try { a.finish(); } catch {} return Promise.resolve(); }
    return Promise.race([a.finished.catch(() => {}), new Promise((r) => setTimeout(r, ms + 150))]).then(() => { try { a.finish(); } catch {} });
  }
  function animateTo(sheet, target, { dur, v0 = 0, flutter = true } = {}) {
    if (document.hidden) { pose(sheet, target); return Promise.resolve(); }
    return new Promise((res) => {
      const t0 = sheet.t, d = target - t0;
      const D = (dur ?? Math.max(160, Math.min(720, Math.abs(d) * 700))) * (window.__slow || 1);
      const start = performance.now();
      const ease = (p) => (v0 ? 1 - Math.pow(1 - p, 2.2) : p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
      const step = (now) => {
        const p = Math.min(1, (now - start) / D);
        pose(sheet, t0 + d * ease(p));
        if (p < 1 && !document.hidden) return nextFrame(step);
        if (document.hidden) { pose(sheet, target); return res(); }
        if (!flutter || reduce.matches) return res();
        // released sheets fall with a slight overshoot and one small settle
        const s2 = performance.now();
        const settle = (n2) => {
          const q = Math.min(1, (n2 - s2) / (260 * (window.__slow || 1)));
          pose(sheet, target, Math.sin(q * Math.PI) * (1 - q) * 0.16 * (target === 1 || target === 0 ? 1 : 0));
          if (q < 1 && !document.hidden) nextFrame(settle); else { pose(sheet, target); res(); }
        };
        nextFrame(settle);
      };
      nextFrame(step);
    });
  }

  async function turn(dir) {
    if (Z.s > 1) { resetZoom(); setTimeout(() => turn(dir), reduce.matches ? 0 : 340); return; }
    if (busy) { pending = Math.max(0, Math.min(spreads.length - 1, (pending ?? k) + dir)); return; }
    if (document.hidden) { const t = k + dir; if (t >= 0 && t < spreads.length) { k = t; render(false); } return; }
    if (mode === 'single') return slide(dir);
    if (reduce.matches) return fadeTo(k + dir);
    const sheet = beginTurn(dir);
    if (!sheet) return;
    const target = dir > 0 ? 1 : 0;
    await animateTo(sheet, target, { dur: 680 });
    endTurn(sheet, true);
  }
  async function fadeTo(to) {
    if (busy || to < 0 || to >= spreads.length || to === k) return;
    busy = true;
    settled(book.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' })).then(() => {
      book.getAnimations().forEach((x) => x.cancel());
      k = to; busy = false; render(false);
      settled(book.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }));
      runPending();
      live.textContent = `Now showing ${pageLabel(spreads[k])}.`;
    });
  }
  async function slide(dir) {
    const to = k + dir;
    if (busy || to < 0 || to >= spreads.length) return;
    busy = true;
    const out = leaf.r.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-dir * 40}%) rotate(${-dir * 1.5}deg)`, opacity: 0 }], { duration: reduce.matches ? 1 : 220, easing: 'ease-in' });
    await settled(out);
    k = to; busy = false; render(true);
    runPending();
    leaf.r.animate([{ transform: `translateX(${dir * 30}%) rotate(${dir * 1.2}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: reduce.matches ? 1 : 300, easing: 'cubic-bezier(.2,.7,.2,1)' });
    live.textContent = `Now showing ${pageLabel(spreads[k])}.`;
  }
  function go(to) {
    to = Math.max(0, Math.min(spreads.length - 1, to));
    if (to === k) return;
    if (Z.s > 1) resetZoom(false);
    if (busy) { pending = to; return; }
    if (document.hidden) { k = to; render(false); return; }
    if (Math.abs(to - k) === 1) return turn(to - k);
    fadeTo(to);
  }

  // ------------------------------------------------------------ pointer: drag from anywhere along the outer edge
  let drag = null;
  function bookPoint(e) { const r = book.getBoundingClientRect(); return { x: e.clientX - r.left - (mode === 'single' ? 0 : pw), y: e.clientY - r.top }; }
  for (const side of ['l', 'r']) {
    const btn = grab[side];
    btn.addEventListener('pointerenter', () => { if (!busy && mode === 'spread') leaf[side].classList.add('hint'); });
    btn.addEventListener('pointerleave', () => leaf[side].classList.remove('hint'));
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || busy || Z.s > 1) return;
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      const p = bookPoint(e);
      drag = { side, dir: side === 'r' ? 1 : -1, x0: e.clientX, y0: e.clientY, p, sheet: null, hist: [], btn };
      leaf[side].classList.add('press');
    });
    btn.addEventListener('pointermove', (e) => {
      if (!drag || drag.btn !== btn) return;
      const dx = e.clientX - drag.x0;
      if (!drag.sheet) {
        if (Math.abs(dx) < 6) return;
        if (mode !== 'spread') return;
        const gy = Math.max(-1, Math.min(1, (drag.p.y / ph - 0.5) * -2));
        drag.sheet = beginTurn(drag.dir, gy * 0.9);
        if (!drag.sheet) { drag = null; return; }
      }
      const p = bookPoint(e);
      // free edge follows the hand
      let lo = 0, hi = 1;
      for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (edgeX(m, drag.dir) > p.x) lo = m; else hi = m; }
      const t = (lo + hi) / 2;
      pose(drag.sheet, t);
      drag.hist.push([performance.now(), e.clientX]);
      if (drag.hist.length > 6) drag.hist.shift();
    });
    const release = async (e) => {
      if (!drag || drag.btn !== btn) return;
      const d = drag; drag = null;
      leaf[side].classList.remove('press');
      if (!d.sheet) {   // a click on the edge turns the page
        if (e.type === 'pointerup' && Math.abs(e.clientX - d.x0) < 6) turn(d.dir);
        return;
      }
      const h = d.hist, n = h.length;
      const v = n > 1 ? (h[n - 1][1] - h[0][1]) / Math.max(1, h[n - 1][0] - h[0][0]) : 0; // px per ms
      const u = d.dir > 0 ? d.sheet.t : 1 - d.sheet.t;
      const flick = -v * d.dir; // positive when moving in the turning direction
      const complete = flick > 0.45 ? true : flick < -0.45 ? false : u > 0.42;
      const target = complete ? (d.dir > 0 ? 1 : 0) : (d.dir > 0 ? 0 : 1);
      const dist = Math.abs(target - d.sheet.t);
      const speed = Math.max(0.6, Math.abs(v) * 1.4);
      await animateTo(d.sheet, target, { dur: Math.max(170, Math.min(620, (dist * 640) / speed)), v0: 1 });
      endTurn(d.sheet, complete);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('click', (e) => { if (e.detail === 0) turn(side === 'r' ? 1 : -1); }); // keyboard activation
  }

  // swipe for the single-sheet view
  let sw0 = null;
  desk.addEventListener('pointerdown', (e) => { if (pts.size > 1) sw0 = null; else if (mode === 'single' && Z.s === 1 && !e.target.closest('input,button,canvas,table.ws')) sw0 = { x: e.clientX, y: e.clientY }; });
  desk.addEventListener('pointerup', (e) => {
    if (!sw0 || Z.s > 1) { sw0 = null; return; } const dx = e.clientX - sw0.x, dy = e.clientY - sw0.y; sw0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) { desk._swiped = true; setTimeout(() => (desk._swiped = false), 60); slide(dx < 0 ? 1 : -1); }
  });

  // ------------------------------------------------------------ keyboard
  document.addEventListener('keydown', (e) => {
    if (mode === 'flow') return;
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable],table.ws')) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (Z.s > 1) {
      const pan = { ArrowUp: 120, ArrowDown: -120 };
      if (e.key === 'Escape') { e.preventDefault(); resetZoom(); return; }
      if (e.key in pan) { e.preventDefault(); Z.y += pan[e.key]; applyZoom(true); return; }
    }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAbout(Z.s * 1.35); return; }
    if (e.key === '-') { e.preventDefault(); zoomAbout(Z.s / 1.35); return; }
    const map = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };
    if (e.key in map) { e.preventDefault(); turn(map[e.key]); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(spreads.length - 1); }
  });

  // ------------------------------------------------------------ zoom: bring the paper closer
  // The whole sheet scales, type included, so a zoomed page stays the printed page, only sharper.
  const Z = { s: 1, x: 0, y: 0 };
  const pts = new Map();                       // live touches, for pinch
  const SMAX = 6;
  /** the paper's edges in desk pixels, before zoom */
  function extent() {
    const l = parseFloat(book.style.left) + (book._x || 0), t = parseFloat(book.style.top), s = spreads[k];
    if (mode === 'single') return { x0: l, x1: l + pw, y0: t, y1: t + ph };
    return { x0: s.l ? l : l + pw, x1: s.r ? l + 2 * pw : l + pw, y0: t, y1: t + ph };
  }
  function applyZoom(animate) {
    if (Z.s <= 1.02) { Z.s = 1; Z.x = Z.y = 0; }
    else {
      const W = desk.clientWidth, H = desk.clientHeight, e = extent(), m = 24;
      const hold = (v, a, b, V) => (b - a) * Z.s + 2 * m <= V ? (V - (a + b) * Z.s) / 2 : Math.max(V - m - b * Z.s, Math.min(m - a * Z.s, v));
      Z.x = hold(Z.x, e.x0, e.x1, W); Z.y = hold(Z.y, e.y0, e.y1, H);
    }
    zoomer.classList.toggle('glide', !!animate && !reduce.matches);
    zoomer.style.transform = `translate(${Z.x.toFixed(2)}px, ${Z.y.toFixed(2)}px) scale(${Z.s.toFixed(4)})`;
    desk.style.setProperty('--z', Z.s);
    desk.classList.toggle('zoomed', Z.s > 1);
    body.classList.toggle('closeup', Z.s > 1);
    if (zoomBtn) { zoomBtn.textContent = Z.s > 1 ? 'Zoom out' : 'Zoom in'; zoomBtn.setAttribute('aria-pressed', String(Z.s > 1)); }
  }
  function resetZoom(animate = true) { if (Z.s === 1 && animate) return; Z.s = 1; applyZoom(animate); }
  /** scale so that a desk point (default: the middle) stays put */
  function zoomAbout(s, px = desk.clientWidth / 2, py = desk.clientHeight / 2, animate = true) {
    s = Math.max(1, Math.min(SMAX, s));
    Z.x = px - ((px - Z.x) / Z.s) * s; Z.y = py - ((py - Z.y) / Z.s) * s; Z.s = s;
    applyZoom(animate);
  }
  /** body copy is about 22 scan pixels tall on a 1414 pixel page: how far to zoom for it to read at 17px */
  const legible = () => 17 / ((22 * pw) / 1414);
  const deskPoint = (e) => { const r = desk.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function zoomToStory(blocks, at) {
    const r0 = desk.getBoundingClientRect(), W = desk.clientWidth, H = desk.clientHeight;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const el of blocks) {
      const r = el.getBoundingClientRect();
      a = Math.min(a, (r.left - r0.left - Z.x) / Z.s); c = Math.max(c, (r.right - r0.left - Z.x) / Z.s);
      b = Math.min(b, (r.top - r0.top - Z.y) / Z.s); d = Math.max(d, (r.bottom - r0.top - Z.y) / Z.s);
    }
    const need = legible();
    const s = Math.max(1.4, Math.min(SMAX, Math.max(need, Math.min((W - 72) / (c - a), need * 1.3))));
    const mid = (lo, hi, V, p) => ((hi - lo) * s <= V - 48 ? (lo + hi) / 2 : Math.max(lo + (V / 2 - 36) / s, Math.min(hi - (V / 2 - 36) / s, p)));
    Z.s = s;
    Z.x = W / 2 - mid(a, c, W, at ? at.x : a) * s;
    Z.y = H / 2 - mid(b, d, H, at ? at.y : b) * s;
    applyZoom(true);
  }
  const NOZOOM = 'input,button,a,canvas,table.ws,.pz-tools,.b-puzzle.pz-maze,.grab';
  desk.addEventListener('click', (e) => {
    if (busy || desk._swiped || desk._panned || e.target.closest(NOZOOM)) return;
    if (e.detail && desk.contains(document.activeElement)) document.activeElement.blur();   // a mouse click leaves no focus ring behind
    const ins = e.target.closest('.insert'); if (ins && ins._justDragged) return;
    if (Z.s > 1) { resetZoom(); return; }
    const pg = e.target.closest('.pg'); if (!pg) return;
    const p = deskPoint(e), st = e.target.closest('[data-story]');
    if (st) zoomToStory([...pg.querySelectorAll(`:scope > .pg-in > [data-story="${st.dataset.story}"]`)], p);
    else { const s = legible(); Z.s = 1; Z.x = Z.y = 0; zoomAbout(Math.max(1.4, s), p.x, p.y); }
  });
  zoomBtn?.addEventListener('click', () => { if (Z.s > 1) resetZoom(); else zoomAbout(Math.max(1.4, legible())); });
  // drag to move around, pinch to scale
  let pan = null, pinch = null;
  desk.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') pts.set(e.pointerId, deskPoint(e));
    if (pts.size === 2 && !busy) { const [p, q] = [...pts.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), s: Z.s }; pan = null; return; }
    if (Z.s > 1 && e.button === 0 && !e.target.closest('input,button,a,.b-puzzle.pz-maze,table.ws')) pan = { id: e.pointerId, x: e.clientX, y: e.clientY, zx: Z.x, zy: Z.y, moved: false };
  }, true);
  desk.addEventListener('pointermove', (e) => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, deskPoint(e));
    if (pinch && pts.size === 2) {
      const [p, q] = [...pts.values()];
      desk._panned = true;
      zoomAbout(pinch.s * (Math.hypot(p.x - q.x, p.y - q.y) / Math.max(20, pinch.d)), (p.x + q.x) / 2, (p.y + q.y) / 2, false);
      return;
    }
    if (!pan || pan.id !== e.pointerId) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!pan.moved) { if (Math.hypot(dx, dy) < 5) return; pan.moved = true; desk._panned = true; desk.classList.add('panning'); try { desk.setPointerCapture(e.pointerId); } catch {} }
    Z.x = pan.zx + dx; Z.y = pan.zy + dy; applyZoom(false);
  });
  const lift = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pan && pan.id === e.pointerId) pan = null;
    desk.classList.remove('panning');
    if (!pts.size) setTimeout(() => (desk._panned = false), 30);
  };
  desk.addEventListener('pointerup', lift); desk.addEventListener('pointercancel', lift);
  desk.addEventListener('wheel', (e) => {
    const p = deskPoint(e);
    if (!e.ctrlKey && Z.s === 1) { e.preventDefault(); scrollTurn(e); return; }
    if (busy) { e.preventDefault(); return; }
    if (e.ctrlKey) { e.preventDefault(); zoomAbout(Z.s * Math.exp(-e.deltaY * (e.deltaMode ? 0.12 : 0.008)), p.x, p.y, false); return; }
    if (Z.s > 1) { e.preventDefault(); const u = e.deltaMode ? 30 : 1; Z.x -= e.deltaX * u; Z.y -= e.deltaY * u; applyZoom(false); }
  }, { passive: false });
  // scrolling turns the sheets: one push, one page, however long a trackpad keeps coasting
  const roll = { sum: 0, last: 0, free: true, peak: 0 };
  function scrollTurn(e) {
    const now = performance.now(), d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode ? 30 : 1), a = Math.abs(d);
    if (now - roll.last > 160) { roll.sum = 0; roll.free = true; roll.peak = 0; }
    roll.last = now;
    if (!roll.free && !busy && a > roll.peak * 1.6 + 24) { roll.free = true; roll.sum = 0; }   // a fresh push on top of the glide
    roll.peak = roll.free ? Math.max(roll.peak, a) : a;
    if (!roll.free || busy) return;
    roll.sum += d;
    if (Math.abs(roll.sum) < 40) return;
    roll.free = false; const dir = Math.sign(roll.sum); roll.sum = 0;
    turn(dir);
  }
  // keyboard path: every story can be focused, Enter brings it close
  function makeStoriesFocusable(pg) {
    const seen = new Set();
    for (const b of pg.querySelectorAll(':scope > .pg-in > [data-story]')) {
      const id = b.dataset.story;
      if (seen.has(id)) continue;
      seen.add(id);
      if (b.dataset.kb === '1' || b.querySelector('input')) continue;
      b.dataset.kb = '1'; b.tabIndex = 0;
      b.addEventListener('keydown', (e) => {
        if (e.target !== b || mode === 'flow' || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        if (Z.s > 1) resetZoom(); else zoomToStory([...pg.querySelectorAll(`:scope > .pg-in > [data-story="${id}"]`)]);
      });
    }
  }

  // ------------------------------------------------------------ sound (off by default)
  let audio = null, soundOn = false;
  try { soundOn = localStorage.getItem('corgi-times:sound') === 'on'; } catch {}
  const setSoundBtn = () => { soundBtn.setAttribute('aria-pressed', String(soundOn)); soundBtn.textContent = soundOn ? 'Sound on' : 'Sound off'; };
  if (soundBtn) {
    setSoundBtn();
    soundBtn.addEventListener('click', () => { soundOn = !soundOn; try { localStorage.setItem('corgi-times:sound', soundOn ? 'on' : 'off'); } catch {} setSoundBtn(); if (soundOn) rustle(1, 0.5); });
  }
  function rustle(dir = 1, amt = 1) {
    if (!soundOn) return;
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      const ctx = audio, dur = 0.55 * amt + 0.15;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        const p = i / d.length;
        const crackle = Math.random() < 0.004 ? (Math.random() - 0.5) * 3 : 0;
        last = last * 0.55 + (Math.random() * 2 - 1) * 0.45;
        d[i] = (last + crackle) * Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.25)), 1.6) * (0.6 + 0.4 * Math.sin(p * 37 * dir));
      }
      const src = ctx.createBufferSource(); src.buffer = buf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.6;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700;
      const g = ctx.createGain(); g.gain.value = 0.16 * amt;
      src.connect(bp).connect(hp).connect(g).connect(ctx.destination);
      src.start();
    } catch {}
  }

  // ------------------------------------------------------------ modes, resize, hash
  function setMode(m) {
    if (mode === 'flow' && m !== 'flow' && setMode.ran) {     // keep the reader's place
      const at = pages.find((p) => p.getBoundingClientRect().bottom > innerHeight * 0.3);
      if (at) history.replaceState(null, '', '#p' + at.dataset.n);
    }
    setMode.ran = true;
    mode = m;
    body.classList.toggle('flow', m === 'flow');
    body.classList.toggle('ready', m !== 'flow');
    body.classList.toggle('textonly', m === 'flow' && view === 'text');
    book.classList.toggle('single-mode', m === 'single');
    viewBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    if (zoomBtn) zoomBtn.hidden = m === 'flow';
    if (m === 'flow') {
      for (const p of [...desk.querySelectorAll('.pg')]) if (!p.closest('.turner')) releasePage(p);
      seq.forEach((p) => article.append(p));
      article.querySelectorAll('.pg-blank').forEach((p) => (p.hidden = true));
      initPuzzles(article);
      if (foLine) foLine.querySelector('.fo-page').textContent = total + ' pages';
      return;
    }
    seq.forEach((p) => { if (p.classList.contains('pg-blank')) p.hidden = false; bench.append(p); });
    const cur = currentPageN();
    spreads = m === 'single' ? spreadsSingle : spreadsDouble;
    k = Math.max(0, spreads.findIndex((s) => nOf(s.l) === cur || nOf(s.r) === cur));
    layout();
    render(false);
    readyType();
    scrollTo(0, 0);
  }
  function readyType() {
    void bench.offsetHeight;                                  // asks the browser for every font the issue uses
    document.fonts.ready.then(() => { if (mode === 'flow') return; const first = !typeReady; typeReady = true; for (const p of seq) { if (first && p !== carried) unfit(p); fitAll(p); } });
  }
  const modeFor = () => (view === 'text' || view === 'read' ? 'flow' : small.matches ? 'single' : 'spread');
  function setView(v) {
    if (v === view || busy) return;
    const n = currentPageN(), wasFlow = mode === 'flow';
    view = v;
    const m = modeFor();
    if (m === 'flow' && wasFlow) {                           // photos on or off, same place
      const at = pages.find((p) => p.getBoundingClientRect().bottom > 120), y = at?.getBoundingClientRect().top;
      setMode.ran = false; setMode(m);
      if (at) scrollBy(0, at.getBoundingClientRect().top - y);
      return;
    }
    setMode(m);
    if (m === 'flow') { const el = pages.find((p) => +p.dataset.n === n); scrollTo(0, n > 1 && el ? el.getBoundingClientRect().top + scrollY - 40 : 0); }
  }
  document.querySelector('.toc')?.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-page]'); if (!a) return;
    e.preventDefault();
    const pg = pages.find((p) => p.dataset.n === a.dataset.page), to = pg?.querySelector(`[data-story="${a.dataset.to}"].st-open`) || pg;
    to?.scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' });
  });
  viewBtns.forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  function currentPageN() {
    const m = /#p(\d+)/.exec(location.hash);
    return m ? +m[1] : 1;
  }
  let rz = 0;
  const onResize = () => {
    const r = desk.getBoundingClientRect();
    if (mode === 'flow' ? small.matches === onResize.small : layout.size === r.width + 'x' + r.height && small.matches === onResize.small) return;
    clearTimeout(rz);
    rz = setTimeout(() => {
      if (onResize.small !== small.matches) { if (view !== 'text') view = small.matches ? 'read' : 'pages'; onResize.small = small.matches; }
      const want = modeFor();
      if (want !== mode) setMode(want);
      else if (mode !== 'flow' && !busy) { layout(); render(false); }
    }, 120);
  };
  onResize.small = small.matches;
  new ResizeObserver(onResize).observe(desk);
  addEventListener('resize', onResize);
  addEventListener('hashchange', () => {
    const n = currentPageN();
    if (mode === 'flow') return;
    const t = spreads.findIndex((s) => nOf(s.l) === n || nOf(s.r) === n);
    if (t >= 0 && t !== k) go(t);
  });

  // ------------------------------------------------------------ start
  const startN = currentPageN();
  if (small.matches) view = 'read';
  if (!small.matches) { // the front page hands its paper texture over, so the first frame is complete
    const g = sheetIn(innerWidth, innerHeight);
    if (tex.restoreSkin?.(g.pw, g.ph)) document.documentElement.classList.add('skinned');
  }
  setMode(modeFor());
  if (mode === 'flow' && location.hash) article.querySelector('[data-pid="p' + startN + '"]')?.scrollIntoView();

  // every page is one scan: fetch and decode them all soon, so a turning sheet never shows an empty photo
  setTimeout(() => { const seen = new Set(); for (const im of document.querySelectorAll('.pg img')) { im.loading = 'eager'; if (!seen.has(im.src)) { seen.add(im.src); im.decode?.().catch(() => {}); } } }, 900);

  // dev hook for testing the wave mid-motion
  window.__reader = { turn, go, get k() { return k; }, spreads, pose: (dir, t, g = 0.35) => { const s = beginTurn(dir, g); if (s) pose(s, t); return s; }, end: (s, c) => endTurn(s, c), zoom: Z };
}
