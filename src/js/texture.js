// Paper surface, generated per sheet size and reused as images. Nothing here runs per frame.
//   --grain            fine tooth of the newsprint (dark only: printed blacks stay black)
//   --relief-r-0..4    five lit sheets, right page (gutter on its left edge)
//   --relief-l-0..4    the same five sheets, left page; l-n and r-n are one spread, so the crease meets at the gutter
//   --relief-ins       a loose insert (no centre fold)
// The pixel work runs in a worker (OffscreenCanvas) when it can, otherwise on the main thread in short slices.

// ----------------------------------------------------------------------------------------------------------------
// Pure generators. They are also stringified into the worker, so: plain function declarations, no outer references.

function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + (s | 0) * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, s, P) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  let x0 = xi, y0 = yi, x1 = xi + 1, y1 = yi + 1;
  if (P) { x0 = ((x0 % P) + P) % P; y0 = ((y0 % P) + P) % P; x1 = ((x1 % P) + P) % P; y1 = ((y1 % P) + P) % P; }
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function rng(seed) { let t = seed >>> 0; return function () { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/** Grain tile, S px (drawn at 2x: CSS shows it at S/2). Fine tooth, faint formation cloud, a few hair fibres. Dark only. */
function* grainDraw(g, S) {
  const img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const tooth = 0.55 * hash(x, y, 7) + 0.45 * vnoise(x / 2, y / 2, 11, S / 2);
    const cloud = 0.6 * vnoise(x / 32, y / 32, 3, S / 32) + 0.4 * vnoise(x / 128, y / 128, 5, S / 128);
    const a = Math.max(0, tooth - 0.56) * 34 + Math.max(0, cloud - 0.5) * 12;
    d[i] = 66; d[i + 1] = 58; d[i + 2] = 44; d[i + 3] = Math.min(18, a);
    if (x === S - 1 && (y & 15) === 15) yield;
  }
  g.putImageData(img, 0, 0);
  const r = rng(42);
  g.lineCap = 'round';
  for (let k = 0; k < 170; k++) {
    const x = r() * S, y = r() * S, a = r() * Math.PI, l = 4 + r() * 16, bend = (r() - 0.5) * 4;
    g.strokeStyle = `rgba(60,52,40,${0.025 + r() * 0.035})`;
    g.lineWidth = 0.5 + r() * 0.6;
    for (const ox of [0, -S, S]) for (const oy of [0, -S, S]) {
      g.beginPath(); g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + Math.cos(a) * l * 0.5 - Math.sin(a) * bend, y + oy + Math.sin(a) * l * 0.5 + Math.cos(a) * bend, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      g.stroke();
    }
  }
}

/** The physical state of sheet n: where it was folded, how hard, and what else happened to it. */
function sheetParams(n) {
  const r = rng(9001 + n * 7919);
  const pm = (a) => (r() * 2 - 1) * a;
  // hand-tuned character per sheet, jittered by the seed
  const base = [
    { cy: -0.004, depth: 1.0, sharp: 1.0, broken: 0.35, wander: 1.0, tent: 1.0, second: 0, dents: 2, corner: -1, gutter: 1.0 },
    { cy: 0.012, depth: 1.3, sharp: 1.35, broken: 0.2, wander: 0.7, tent: 1.3, second: 1, dents: 4, corner: -1, gutter: 1.1 },
    { cy: 0.002, depth: 0.32, sharp: 0.7, broken: 0.6, wander: 0.5, tent: 0.3, second: 0, dents: 0, corner: -1, gutter: 0.7 },
    { cy: -0.014, depth: 1.15, sharp: 0.85, broken: 0.45, wander: 1.8, tent: 1.1, second: 0, dents: 3, corner: 1, gutter: 1.0 },
    { cy: 0.007, depth: 0.85, sharp: 1.15, broken: 0.75, wander: 1.2, tent: 0.8, second: 1, dents: 2, corner: 2, gutter: 0.9 },
  ][n % 5];
  const p = Object.assign({}, base);
  p.seed = 31 + n * 101;
  p.cy = 0.5 + base.cy + pm(0.002);
  p.slope = pm(0.0045) + (n === 3 ? 0.004 : 0);          // fraction of height across the whole spread
  p.second = base.second ? { x: (r() < 0.5 ? 0.5 : 1.5) + pm(0.08), tilt: pm(0.03), depth: 0.18 + r() * 0.12 } : null;
  p.dents = [];
  for (let k = 0; k < base.dents; k++) {
    const edge = r();
    p.dents.push({
      x: edge < 0.5 ? (r() < 0.5 ? 0.04 + r() * 0.2 : 1.76 + r() * 0.2) : 0.1 + r() * 1.8,   // in page widths across the spread
      y: edge < 0.5 ? 0.15 + r() * 0.7 : (r() < 0.5 ? 0.03 + r() * 0.1 : 0.87 + r() * 0.1),
      len: 18 + r() * 46, ang: r() * Math.PI, depth: 0.25 + r() * 0.3, dimple: r() < 0.4,
    });
  }
  // corner: 0 top-left of left page, 1 top-right of right page, 2 bottom-left of left page, 3 bottom-right of right page
  p.corner = base.corner < 0 ? null : { which: base.corner, size: 55 + r() * 40, ang: pm(0.25), lift: 0.02 + r() * 0.012 };
  return p;
}

/**
 * Lit relief, W x H, for one side of sheet n. side 'l' | 'r' | 'ins'. Generator: yields between row bands.
 * Units: u = page height / 1000. Light from the upper left.
 */
function* reliefGen(W, H, side, n, out) {
  const p = sheetParams(n);
  const k = H / 1000;                 // px per u
  const ins = side === 'ins';
  const amp = ins ? 0.45 : 1;
  const hm = new Float32Array(W * H);
  // per column: spread x, crease line and its local strength, gutter valley
  const sxA = new Float32Array(W), ycA = new Float32Array(W), dA = new Float32Array(W), gA = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const sx = side === 'l' ? x + 0.5 : W + x + 0.5;      // spread px, gutter at sx = W
    const fx = sx / W;                                    // 0..2 page widths
    sxA[x] = sx;
    ycA[x] = H * (p.cy + p.slope * (fx - 1))
      + k * p.wander * ((vnoise(fx * 2.2, 0.5, p.seed + 3) - 0.5) * 5 + (vnoise(fx * 13, 1.5, p.seed + 4) - 0.5) * 1.6 + (vnoise(fx * 60, 2.5, p.seed + 5) - 0.5) * 0.5);
    const br = vnoise(fx * 9, 3.5, p.seed + 6) * 0.7 + vnoise(fx * 31, 4.5, p.seed + 7) * 0.3;
    dA[x] = p.depth * (1 - p.broken + p.broken * smooth(0.28, 0.62, br));
    const gx = Math.abs(sx - W) / k;                      // u from the gutter
    gA[x] = ins ? 0 : -p.gutter * (0.55 * Math.exp(-gx / 2.2) + 1.5 * Math.exp(-(gx * gx) / 700));
  }
  // broad unevenness on a coarse grid, bilinear
  const G = 16, cw = Math.ceil(W / G) + 2, ch = Math.ceil(H / G) + 2, coarse = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const sx = (side === 'l' ? i * G : W + i * G) / H, sy = (j * G) / H;
    coarse[j * cw + i] = (vnoise(sx * 2.6, sy * 2.6, p.seed + 9) - 0.5) * 6 + (vnoise(sx * 7, sy * 7, p.seed + 10) - 0.5) * 1.4;
  }
  const w1 = (ins ? 1.6 : 1.25) / p.sharp, wt = 70 + 40 * (1 - p.tent);
  for (let y = 0; y < H; y++) {
    const cj = y / G, j0 = Math.floor(cj), fj = cj - j0;
    for (let x = 0; x < W; x++) {
      const ci = x / G, i0 = Math.floor(ci), fi = ci - i0, c0 = j0 * cw + i0;
      let z = (coarse[c0] * (1 - fi) + coarse[c0 + 1] * fi) * (1 - fj) + (coarse[c0 + cw] * (1 - fi) + coarse[c0 + cw + 1] * fi) * fj;
      const dy = (y + 0.5 - ycA[x]) / k, ady = Math.abs(dy);
      {
        const D = dA[x] * amp;
        z -= 0.55 * D * Math.exp(-ady / (dy < 0 ? w1 * 1.6 : w1 * 0.8));    // the fold itself: a thin shadow above, a thinner highlight below
        z -= p.depth * amp * (0.8 * Math.exp(-(dy * dy) / 1500) + 0.7 * Math.exp(-(dy * dy) / 14000)); // soft trough either side
        z += 1.1 * p.tent * amp * (1 - Math.exp(-ady / wt)) * (dy < 0 ? 1 : 0.75); // halves lie at slightly different angles
      }
      z += gA[x];
      hm[y * W + x] = z;
    }
    if ((y & 31) === 31) yield;
  }
  // second, softer fold (a quarter fold that was pressed out)
  if (p.second && !ins) {
    const s = p.second;
    for (let y = 0; y < H; y++) {
      const lineX = s.x * W + (y - H / 2) * s.tilt;          // spread px
      for (let x = 0; x < W; x++) {
        const d = Math.abs(sxA[x] - lineX) / k;
        if (d < 120) hm[y * W + x] -= s.depth * (0.5 * Math.exp(-d / 2) + 0.9 * Math.exp(-(d * d) / 900));
      }
    }
    yield;
  }
  // handling dents: short crimps and the odd thumb dimple
  for (const dn of ins ? [] : p.dents) {
    const cx = dn.x * W, cy = dn.y * H, ca = Math.cos(dn.ang), sa = Math.sin(dn.ang), half = dn.len / 2;
    const R = (half + 30) * k;
    const sx0 = side === 'l' ? 0 : W;
    const x0 = Math.max(0, Math.floor(cx - R - sx0)), x1 = Math.min(W - 1, Math.ceil(cx + R - sx0));
    const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(H - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const ux = (sxA[x] - cx) / k, uy = (y - cy) / k;
      const along = ux * ca + uy * sa, across = -ux * sa + uy * ca;
      if (dn.dimple) { const r2 = ux * ux + uy * uy; hm[y * W + x] -= dn.depth * 1.4 * Math.exp(-r2 / (half * half * 0.25)); continue; }
      const fade = smooth(half, half * 0.35, Math.abs(along));
      hm[y * W + x] -= dn.depth * fade * (0.6 * Math.exp(-Math.abs(across) / 1.1) + 0.5 * Math.exp(-(across * across) / 60));
    }
  }
  // a bent corner: a small triangle tilted along a soft crease
  if (p.corner && !ins) {
    const c = p.corner, onLeft = c.which === 0 || c.which === 2;
    if (onLeft === (side === 'l')) {
      const top = c.which < 2, px = onLeft ? 0 : 2 * W, py = top ? 0 : H;
      const dirx = onLeft ? 1 : -1, diry = top ? 1 : -1;
      const nx = dirx * Math.cos(Math.PI / 4 + c.ang), ny = diry * Math.sin(Math.PI / 4 + c.ang); // unit, pointing into the page
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = ((sxA[x] - px) * nx + (y - py) * ny) / k;    // u from the corner along the normal
        const d = c.size - t;                                   // > 0: inside the bent triangle
        if (d < -40) continue;
        hm[y * W + x] += (d > 0 ? d * c.lift : 0) - 0.35 * Math.exp(-Math.abs(d) / 1.3) - 0.3 * Math.exp(-(d * d) / 300);
      }
    }
  }
  yield;
  // shade
  let Lx = -0.42, Ly = -0.78, Lz = 1; const ll = Math.hypot(Lx, Ly, Lz); Lx /= ll; Ly /= ll; Lz /= ll;
  const sk = 1 / (2 * k);                                       // central difference, per u
  const capS = 0.2, capH = 0.15;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const xl = x > 0 ? i - 1 : i, xr = x < W - 1 ? i + 1 : i, yu = y > 0 ? i - W : i, yd = y < H - 1 ? i + W : i;
      const dx = (hm[xr] - hm[xl]) * sk * (xr - xl === 2 ? 1 : 2), dy = (hm[yd] - hm[yu]) * sk * (yd - yu === 2 * W ? 1 : 2);
      const I = (-dx * Lx - dy * Ly + Lz) / Math.sqrt(dx * dx + dy * dy + 1) - Lz;
      const o = i * 4;
      if (I < 0) { const v = -I * 2.1; out[o] = 34; out[o + 1] = 30; out[o + 2] = 22; out[o + 3] = 255 * capS * (1 - Math.exp(-v / capS)); }
      else { const v = I * 1.25; out[o] = 255; out[o + 1] = 254; out[o + 2] = 248; out[o + 3] = 255 * capH * (1 - Math.exp(-v / capH)); }
    }
    if ((y & 63) === 63) yield;
  }
  // the cut edge catches a little light (outer edges only)
  for (let y = 0; y < H; y++) for (const x of side === 'r' ? [W - 1] : side === 'l' ? [0] : [0, W - 1]) {
    const o = (y * W + x) * 4; out[o] = 255; out[o + 1] = 255; out[o + 2] = 250; out[o + 3] = 90;
  }
}

/** One job: draw into a 2D context of the right size. Generator so the main-thread path can slice it. */
function* jobGen(job, g) {
  if (job.kind === 'grain') { yield* grainDraw(g, job.W); return; }
  const img = g.createImageData(job.W, job.H);
  yield* reliefGen(job.W, job.H, job.side, job.n, img.data);
  g.putImageData(img, 0, 0);
}

// ----------------------------------------------------------------------------------------------------------------
// Worker plumbing

const WORKER_SRC = [hash, vnoise, rng, smooth, grainDraw, sheetParams, reliefGen, jobGen].map(String).join('\n') + `
onmessage = async (e) => {
  const job = e.data;
  try {
    const t0 = performance.now();
    const c = new OffscreenCanvas(job.W, job.H), g = c.getContext('2d');
    for (const _ of jobGen(job, g)) {}
    const blob = await c.convertToBlob({ type: 'image/png' });
    let data = null;
    if (job.keep) { const b = await c.convertToBlob({ type: 'image/webp', quality: 0.92 }); data = new FileReaderSync().readAsDataURL(b); }
    postMessage({ id: job.id, blob, data, ms: performance.now() - t0 });
  } catch (err) { postMessage({ id: job.id, error: String(err) }); }
};`;

let worker = null, workerDead = false, jobSeq = 0;
const pending = new Map();
function getWorker() {
  if (worker || workerDead) return worker;
  try {
    if (typeof OffscreenCanvas === 'undefined' || !('convertToBlob' in OffscreenCanvas.prototype)) throw 0;
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    worker = new Worker(url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); if (e.data.error) p.fail(e.data.error); else p.ok(e.data); };
    worker.onerror = (e) => { e.preventDefault?.(); killWorker(); };
  } catch { killWorker(); }
  return worker;
}
function killWorker() {
  workerDead = true;
  try { worker?.terminate(); } catch {}
  worker = null;
  const all = [...pending.values()]; pending.clear();
  for (const p of all) p.retry();
}

const idle = (urgent) => new Promise((res) => {
  if (urgent) return setTimeout(res, 0);
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => res(), { timeout: 1500 }); else setTimeout(res, 50);
});
const toDataURL = (blob) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });

/** Main-thread path: run the generator in slices of SLICE ms, yielding to the event loop in between. */
const SLICE = 12;
async function runHere(job, urgent) {
  const c = document.createElement('canvas'); c.width = job.W; c.height = job.H;
  const g = c.getContext('2d');
  const it = jobGen(job, g);
  for (;;) {
    await idle(urgent);
    const t0 = performance.now();
    let r;
    do r = it.next(); while (!r.done && performance.now() - t0 < SLICE);
    if (r.done) break;
  }
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  // a second (WebP) encode can run on the main thread here, so reuse the PNG for the cache
  const data = job.keep && blob ? await toDataURL(blob) : null;
  return { blob, data };
}
function runJob(job, urgent) {
  const w = getWorker();
  if (!w) return runHere(job, urgent);
  return new Promise((ok, fail) => {
    const id = ++jobSeq;
    pending.set(id, { ok, fail, retry: () => runHere(job, urgent).then(ok, fail) });
    w.postMessage({ ...job, id });
  });
}

// ----------------------------------------------------------------------------------------------------------------
// Public API

const VARIANTS = 5;
const STORE = 'corgi-times:skin';
const root = () => document.documentElement.style;
const urls = new Map();                     // css var -> object URL currently set
function setVar(name, url, isObject = true) {
  root().setProperty(name, `url("${url}")`);
  const old = urls.get(name);
  if (old && old !== url) setTimeout(() => URL.revokeObjectURL(old), 2500);
  if (isObject) urls.set(name, url); else urls.delete(name);
}

/** Internal size: about device resolution, capped so a sheet stays cheap. */
// Without a worker the PNG encode lands on the main thread, so that path stays at CSS resolution.
function dims(w, h) {
  const offThread = !workerDead && typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined';
  const dpr = offThread ? Math.min(2, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1)) : 1;
  const H = Math.max(64, Math.round(Math.min(h * dpr, offThread ? 1400 : 1000)));
  return { W: Math.max(48, Math.round((w * H) / h)), H };
}
const keyOf = (pw, ph) => { const d = dims(pw, ph); return `${Math.round(pw)}x${Math.round(ph)}@${d.H}`; };

let grainP = null, grainData = null;
function ensureGrain() {
  if (!grainP) {
    grainP = runJob({ kind: 'grain', W: 512, H: 512, keep: true }, true).then(({ blob, data }) => {
      setVar('--grain', URL.createObjectURL(blob));
      grainData = data || grainData;
      save();
    }).catch(() => {});
  }
  return grainP;
}

let run = null;
/** Sets --grain, --relief-ins and --relief-{r,l}-{0..4}. Resolves once grain and variant `first` are set; the rest follow in idle time. */
export function skin(pw, ph, insW, insH, first = 0) {
  first = Math.max(0, Math.min(VARIANTS - 1, first | 0));
  const gp = ensureGrain();
  const key = keyOf(pw, ph);
  if (!run || run.key !== key) {
    const old = run;
    run = { key, pw, ph, insW: insW || pw * 0.9, insH: insH || ph * 0.9, queue: [], done: new Set(), waiters: new Map(), data: {}, timings: [] };
    run.queue.push(first, 'ins');
    for (let n = 0; n < VARIANTS; n++) if (n !== first) run.queue.push(n);
    if (old) for (const list of old.waiters.values()) list.forEach((f) => f()); // superseded: let old callers go
    pump(run);
  }
  const r = run;
  if (!r.done.has(first)) {
    const i = r.queue.indexOf(first);
    if (i > 0) { r.queue.splice(i, 1); r.queue.unshift(first); }
  }
  const mine = r.done.has(first) ? Promise.resolve() : new Promise((res) => { if (!r.waiters.has(first)) r.waiters.set(first, []); r.waiters.get(first).push(res); });
  return Promise.all([gp, mine]).then(() => undefined);
}

async function pump(r) {
  let firstDone = false;
  while (r.queue.length && run === r) {
    const item = r.queue.shift();
    const urgent = !firstDone;
    if (!urgent) await idle(false);
    if (run !== r) return;
    const t0 = performance.now();
    try {
      if (item === 'ins') {
        const d = dims(r.insW, r.insH);
        const { blob } = await runJob({ kind: 'relief', side: 'ins', n: 0, W: d.W, H: d.H }, urgent);
        if (run !== r) return;
        setVar('--relief-ins', URL.createObjectURL(blob));
      } else {
        const d = dims(r.pw, r.ph), keep = item === 0;   // sheet 0 is the one cached for the next page
        const [L, R] = await Promise.all(['l', 'r'].map((side) => runJob({ kind: 'relief', side, n: item, W: d.W, H: d.H, keep }, urgent)));
        if (run !== r) return;
        setVar(`--relief-l-${item}`, URL.createObjectURL(L.blob));
        setVar(`--relief-r-${item}`, URL.createObjectURL(R.blob));
        if (keep) { r.data.l0 = L.data; r.data.r0 = R.data; }
        r.done.add(item);
        (r.waiters.get(item) || []).forEach((f) => f()); r.waiters.delete(item);
        if (keep) save();
      }
    } catch (e) {
      if (item !== 'ins') { r.done.add(item); (r.waiters.get(item) || []).forEach((f) => f()); r.waiters.delete(item); }
    }
    r.timings.push([item, Math.round(performance.now() - t0)]);
    firstDone = true;
  }
}

function save() { try { saveSkin(); } catch {} }

/** Caches grain and sheet 0 (both sides when they fit) in sessionStorage so the next page can paint them on its first frame. */
export function saveSkin() {
  const r = run;
  if (!grainData || !r || !r.data.r0) return false;
  const rec = { key: r.key, grain: grainData, r0: r.data.r0, l0: r.data.l0 };
  try {
    let s = JSON.stringify(rec);
    if (s.length > 2.4e6) { delete rec.l0; s = JSON.stringify(rec); }
    sessionStorage.setItem(STORE, s);
    return true;
  } catch {
    try { delete rec.l0; sessionStorage.setItem(STORE, JSON.stringify(rec)); return true; } catch { return false; }
  }
}

/** Synchronously applies the cached grain and sheet 0 if they were made for this size. */
export function restoreSkin(pw, ph) {
  let rec = null;
  try { rec = JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch { return false; }
  if (!rec || rec.key !== keyOf(pw, ph) || !rec.grain || !rec.r0) return false;
  try {
    if (!urls.has('--grain')) { setVar('--grain', rec.grain, false); grainData = grainData || rec.grain; }
    if (!urls.has('--relief-r-0')) setVar('--relief-r-0', rec.r0, false);
    if (rec.l0 && !urls.has('--relief-l-0')) setVar('--relief-l-0', rec.l0, false);
  } catch { return false; }
  return true;
}

/** Back-compat: a standalone grain tile URL. */
export async function grainTile() {
  const { blob } = await runJob({ kind: 'grain', W: 512, H: 512 }, true);
  return URL.createObjectURL(blob);
}

/** Dev: timings of the current run, ms per item (both sides together for a sheet). */
export function skinTimings() { return run ? run.timings.slice() : []; }
