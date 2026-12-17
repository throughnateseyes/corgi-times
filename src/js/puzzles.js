// Playable puzzles, in place on the printed page. Check, reset, progress kept in localStorage.
const KEY = (id) => `corgi-times:puzzle:${id}`;
const load = (id) => { try { return JSON.parse(localStorage.getItem(KEY(id)) || 'null') || {}; } catch { return {}; } };
const save = (id, s) => { try { localStorage.setItem(KEY(id), JSON.stringify(s)); } catch {} };

const PAW = `<svg viewBox="0 0 64 64" aria-hidden="true"><g fill="currentColor"><ellipse cx="32" cy="42" rx="13" ry="11"/><ellipse cx="15" cy="27" rx="6" ry="7.5" transform="rotate(-20 15 27)"/><ellipse cx="26" cy="17" rx="6" ry="8"/><ellipse cx="39" cy="17" rx="6" ry="8"/><ellipse cx="50" cy="27" rx="6" ry="7.5" transform="rotate(20 50 27)"/></g></svg>`;

export function initPuzzles(root) {
  for (const el of root.querySelectorAll('.b-puzzle[data-pz]')) {
    if (el.dataset.ready) { refresh(el); continue; }
    let pz;
    try { pz = JSON.parse(el.dataset.pz); } catch { continue; }
    el.dataset.ready = '1';
    el._pz = pz;
    const kinds = { sudoku, wordsearch, cryptogram, scramble: words, ladder: words, maze };
    const k = kinds[pz.kind];
    if (!k) continue;
    el._api = k(el, pz);
    tools(el, pz);
    refresh(el);
  }
}
/** reload a puzzle's view from storage (after it was played in another copy) */
export function refresh(el) { el._api?.load(load(el._pz.id)); markSolved(el, !!load(el._pz.id).solved, false); }
/** clones for the page turn copy what is typed */
export function syncValues(root) { for (const i of root.querySelectorAll('.b-puzzle input')) i.setAttribute('value', i.value); }

function tools(el, pz) {
  const bar = document.createElement('div');
  bar.className = 'pz-tools';
  const label = { sudoku: 'Sudoku', wordsearch: 'Word search', cryptogram: 'Cryptogram', scramble: 'Scramble', ladder: 'Ladder', maze: 'Maze' }[pz.kind];
  bar.innerHTML = `${pz.kind === 'maze' ? '' : `<button type="button" class="pz-b pz-check" aria-label="Check ${label}">Check</button>`}<button type="button" class="pz-b pz-reset" aria-label="Reset ${label}">${pz.kind === 'maze' ? 'Erase' : 'Reset'}</button><span class="pz-msg" role="status" aria-live="polite"></span>`;
  el.append(bar);
  const msg = bar.querySelector('.pz-msg');
  bar.querySelector('.pz-check')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = el._api.check();
    msg.textContent = r.msg;
    msg.dataset.ok = r.ok ? '1' : '';
    if (r.solved) { const s = load(pz.id); s.solved = true; save(pz.id, s); markSolved(el, true, true); }
  });
  bar.querySelector('.pz-reset').addEventListener('click', (e) => {
    e.stopPropagation();
    save(pz.id, {});
    el._api.load({});
    msg.textContent = 'Cleared.';
    markSolved(el, false, false);
  });
}

function markSolved(el, on, animate) {
  let paw = el.querySelector(':scope > .paw');
  if (on && !paw) {
    paw = document.createElement('span');
    paw.className = 'paw' + (animate ? ' stamp-in' : '');
    paw.innerHTML = PAW + '<span class="vh">Solved</span>';
    el.append(paw);
  } else if (!on && paw) paw.remove();
  el.classList.toggle('solved', on);
}

const stop = (e) => e.stopPropagation();

// ---------------------------------------------------------------- sudoku
function sudoku(el, pz) {
  const inputs = [...el.querySelectorAll('input[data-i]')];
  const persist = () => { const s = load(pz.id); s.v = Object.fromEntries(inputs.filter((i) => i.value).map((i) => [i.dataset.i, i.value])); delete s.solved; save(pz.id, s); el.classList.remove('solved'); el.querySelector('.paw')?.remove(); };
  for (const i of inputs) {
    i.addEventListener('input', () => { i.value = i.value.replace(/[^1-9]/g, '').slice(-1); i.classList.remove('bad'); persist(); });
    i.addEventListener('keydown', (e) => {
      const n = +i.dataset.i, r = Math.floor(n / 9), c = n % 9;
      const mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      if (!mv) return;
      e.preventDefault(); e.stopPropagation();
      for (let s = 1; s < 9; s++) {
        const rr = (r + mv[0] * s + 9) % 9, cc = (c + mv[1] * s + 9) % 9;
        const t = el.querySelector(`input[data-i="${rr * 9 + cc}"]`);
        if (t) { t.focus(); break; }
      }
    });
    i.addEventListener('pointerdown', stop);
  }
  return {
    load(s) { for (const i of inputs) { i.value = s.v?.[i.dataset.i] || ''; i.classList.remove('bad'); } },
    check() {
      const sol = pz.solution;
      let wrong = 0, empty = 0;
      for (const i of inputs) {
        if (!i.value) { empty++; continue; }
        const ok = sol ? sol[+i.dataset.i] === i.value : true;
        i.classList.toggle('bad', !ok);
        if (!ok) wrong++;
      }
      if (wrong) return { msg: `${wrong} not right yet.` };
      if (empty) return { ok: true, msg: `So far so good. ${empty} to go.` };
      return { ok: true, solved: true, msg: 'Solved.' };
    },
  };
}

// ---------------------------------------------------------------- word search
function wordsearch(el, pz) {
  const table = el.querySelector('table.ws');
  const wrap = el.querySelector('.ws-grid');
  const cells = [...table.querySelectorAll('td')];
  const rows = table.rows.length, cols = table.rows[0]?.cells.length || 0;
  const at = (r, c) => table.rows[r]?.cells[c];
  const words = pz.words.map((w) => ({ raw: w, key: w.replace(/[^A-Za-z]/g, '').toUpperCase() }));
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'ws-marks'); svg.setAttribute('viewBox', `0 0 ${cols} ${rows}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  wrap.append(svg);
  const live = document.createElementNS(svgNS, 'line'); live.setAttribute('class', 'ws-live'); svg.append(live);
  let found = [], start = null, cur = null;
  const line = (a, b, cls) => {
    const l = document.createElementNS(svgNS, 'line');
    l.setAttribute('x1', a[1] + .5); l.setAttribute('y1', a[0] + .5); l.setAttribute('x2', b[1] + .5); l.setAttribute('y2', b[0] + .5);
    l.setAttribute('class', cls); return l;
  };
  const draw = () => {
    svg.querySelectorAll('.ws-found').forEach((n) => n.remove());
    for (const f of found) svg.insertBefore(line(f.a, f.b, 'ws-found'), live);
    for (const li of el.querySelectorAll('.ws-list li')) li.classList.toggle('found', found.some((f) => f.w === li.dataset.w));
  };
  const straight = (a, b) => { const dr = b[0] - a[0], dc = b[1] - a[1]; return dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc); };
  const letters = (a, b) => {
    const dr = Math.sign(b[0] - a[0]), dc = Math.sign(b[1] - a[1]); const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    let s = ''; for (let k = 0; k <= n; k++) s += (at(a[0] + dr * k, a[1] + dc * k)?.textContent || ''); return s.toUpperCase();
  };
  const cellOf = (t) => t && t.dataset && t.dataset.r != null ? [+t.dataset.r, +t.dataset.c] : null;
  const showLive = (a, b) => { if (!a || !b || !straight(a, b)) { live.setAttribute('visibility', 'hidden'); return; } live.setAttribute('visibility', 'visible'); for (const [k, v] of [['x1', a[1] + .5], ['y1', a[0] + .5], ['x2', b[1] + .5], ['y2', b[0] + .5]]) live.setAttribute(k, v); };
  const commit = (a, b) => {
    if (!a || !b || !straight(a, b)) return;
    const s = letters(a, b), rev = [...s].reverse().join('');
    const w = words.find((w) => (w.key === s || w.key === rev) && !found.some((f) => f.w === w.raw));
    if (w) { found.push({ w: w.raw, a, b }); persist(); draw(); if (found.length === words.length) { const st = load(pz.id); st.solved = true; save(pz.id, st); markSolved(el, true, true); } }
  };
  const persist = () => { const s = load(pz.id); s.found = found; save(pz.id, s); };
  table.addEventListener('pointerdown', (e) => {
    const c = cellOf(e.target.closest('td')); if (!c) return;
    e.stopPropagation(); e.preventDefault();
    start = cur = c; showLive(start, cur);
    table.setPointerCapture?.(e.pointerId);
  });
  table.addEventListener('pointermove', (e) => {
    if (!start) return;
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const c = cellOf(t?.closest?.('td')); if (c) { cur = c; showLive(start, cur); }
  });
  const end = () => { if (!start) return; commit(start, cur); start = cur = null; showLive(null, null); };
  table.addEventListener('pointerup', end);
  table.addEventListener('pointercancel', () => { start = cur = null; showLive(null, null); });
  // keyboard: roving focus over cells; Enter or Space marks the first and last letter
  cells.forEach((td, k) => { td.tabIndex = k === 0 ? 0 : -1; });
  let kStart = null;
  table.addEventListener('keydown', (e) => {
    const c = cellOf(e.target); if (!c) return;
    const mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (mv) {
      e.preventDefault(); e.stopPropagation();
      const n = at(Math.min(rows - 1, Math.max(0, c[0] + mv[0])), Math.min(cols - 1, Math.max(0, c[1] + mv[1])));
      if (n) { e.target.tabIndex = -1; n.tabIndex = 0; n.focus(); if (kStart) showLive(kStart, cellOf(n)); }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); e.stopPropagation();
      if (!kStart) { kStart = c; showLive(c, c); } else { commit(kStart, c); kStart = null; showLive(null, null); }
    } else if (e.key === 'Escape' && kStart) { kStart = null; showLive(null, null); e.stopPropagation(); }
  });
  return {
    load(s) { found = Array.isArray(s.found) ? s.found : []; draw(); },
    check() { const left = words.length - found.length; return left ? { ok: true, msg: `${found.length} found, ${left} to go.` } : { ok: true, solved: true, msg: 'All found.' }; },
  };
}

// ---------------------------------------------------------------- cryptogram
function cryptogram(el, pz) {
  const inputs = [...el.querySelectorAll('input[data-c]')];
  const persist = () => { const s = load(pz.id); s.map = {}; for (const i of inputs) if (i.value) s.map[i.dataset.c] = i.value; delete s.solved; save(pz.id, s); };
  for (const i of inputs) {
    i.addEventListener('input', () => {
      const v = i.value.replace(/[^A-Za-z]/g, '').slice(-1).toUpperCase();
      for (const j of inputs) if (j.dataset.c === i.dataset.c) { j.value = v; j.classList.remove('bad'); }
      persist();
      if (v) { const k = inputs.indexOf(i); inputs.slice(k + 1).find((j) => !j.value)?.focus(); }
    });
    i.addEventListener('keydown', (e) => {
      const k = inputs.indexOf(i);
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); inputs[k + 1]?.focus(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); inputs[k - 1]?.focus(); }
      if (e.key === 'Backspace' && !i.value) inputs[k - 1]?.focus();
    });
    i.addEventListener('pointerdown', stop);
  }
  const sol = (pz.solution || '').toUpperCase().replace(/[^A-Z]/g, '');
  return {
    load(s) { for (const i of inputs) { i.value = s.map?.[i.dataset.c] || ''; i.classList.remove('bad'); } },
    check() {
      if (!sol || sol.length !== inputs.length) return { ok: true, msg: 'No answer printed.' };
      let wrong = 0, empty = 0;
      inputs.forEach((i, k) => { if (!i.value) { empty++; return; } const ok = i.value === sol[k]; i.classList.toggle('bad', !ok); if (!ok) wrong++; });
      if (wrong) return { msg: `${wrong} letters off.` };
      if (empty) return { ok: true, msg: 'Right so far.' };
      return { ok: true, solved: true, msg: 'Cracked it.' };
    },
  };
}

// ---------------------------------------------------------------- scramble & ladder
function words(el, pz) {
  const inputs = [...el.querySelectorAll('input.pz-in')];
  const persist = () => { const s = load(pz.id); s.v = inputs.map((i) => i.value); delete s.solved; save(pz.id, s); };
  for (const i of inputs) {
    i.addEventListener('input', () => { i.value = i.value.toUpperCase(); i.classList.remove('bad', 'good'); persist(); });
    i.addEventListener('pointerdown', stop);
    i.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) e.stopPropagation(); });
  }
  return {
    load(s) { inputs.forEach((i, k) => { i.value = s.v?.[k] || ''; i.classList.remove('bad', 'good'); }); },
    check() {
      let wrong = 0, empty = 0;
      for (const i of inputs) {
        const a = (i.dataset.a || '').toUpperCase().replace(/[^A-Z]/g, '');
        const v = i.value.toUpperCase().replace(/[^A-Z]/g, '');
        if (!v) { empty++; continue; }
        const ok = a ? v === a : true;
        i.classList.toggle('bad', !ok); i.classList.toggle('good', ok);
        if (!ok) wrong++;
      }
      if (wrong) return { msg: `${wrong} not right yet.` };
      if (empty) return { ok: true, msg: `Good so far. ${empty} left.` };
      return { ok: true, solved: true, msg: 'All correct.' };
    },
  };
}

// ---------------------------------------------------------------- maze: draw on the printed maze
function maze(el, pz) {
  const cv = el.querySelector('canvas.mz-ink');
  let strokes = [], cur = null;
  const paint = () => {
    const r = el.getBoundingClientRect();
    const dpr = 3; // stays sharp when the page is zoomed
    const w = Math.max(1, Math.round(el.clientWidth * dpr)), h = Math.max(1, Math.round(el.clientHeight * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,92,0,.85)';
    g.lineWidth = Math.max(2, w / 110);
    for (const s of strokes) { if (s.length < 2) continue; g.beginPath(); g.moveTo(s[0][0] * w, s[0][1] * h); for (const p of s) g.lineTo(p[0] * w, p[1] * h); g.stroke(); }
    void r;
  };
  const pt = (e) => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.pz-tools')) return;
    e.stopPropagation(); e.preventDefault();
    cur = [pt(e)]; strokes.push(cur); el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => { if (!cur) return; cur.push(pt(e)); paint(); });
  const end = () => { if (!cur) return; cur = null; const s = load(pz.id); s.strokes = strokes.map((st) => st.map((p) => [+p[0].toFixed(4), +p[1].toFixed(4)])); save(pz.id, s); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  new ResizeObserver(() => paint()).observe(el);
  el.tabIndex = -1;
  return { load(s) { strokes = Array.isArray(s.strokes) ? s.strokes : []; paint(); }, check() { return { ok: true, msg: '' }; } };
}
