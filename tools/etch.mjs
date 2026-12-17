// The engraver's hand, and the footer drawing made with it.
// Etch is ported from Nate Bautista's own plate engraver (the San Francisco panorama on throughnateseyes.com).
// Every mark is a filled ribbon that lands, swells and lifts; nothing is ruled, and hatching ends by hand.
// The drawing is seeded, so every build cuts the same plate.

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const h1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return h1(i) * (1 - u) + h1(i + 1) * u; };
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

export class Etch {
  /** k: output units per drawing unit. Whole numbers keep the file small. */
  constructor(seed, k = 10) { this.r = mulberry(seed); this.k = k; this.out = []; this.buf = ''; this.ink = '#161616'; }
  rr(a, b) { return a + (b - a) * this.r(); }
  /** Print what is cut so far, in the current ink. */
  flush() { if (this.buf) this.out.push(`<path fill="${this.ink}" d="${this.buf}"/>`); this.buf = ''; return this; }
  use(ink) { if (ink !== this.ink) { this.flush(); this.ink = ink; } return this; }
  /** Lift off everything cut since the last lift, as its own layer. */
  lift() { const s = this.svg(); this.out = []; return s; }
  svg() { this.flush(); return `<g transform="scale(${1 / this.k})">${this.out.join('')}</g>`; }
  poly(pts) {
    const k = this.k; let px = Math.round(pts[0][0] * k), py = Math.round(pts[0][1] * k), s = `M${px} ${py}l`, sep = '';
    for (let i = 1; i < pts.length; i++) { const x = Math.round(pts[i][0] * k), y = Math.round(pts[i][1] * k), dx = x - px, dy = y - py; if (!dx && !dy) continue; s += `${dx < 0 ? '' : sep}${dx}${dy < 0 ? '' : ' '}${dy}`; sep = ' '; px = x; py = y; }
    this.buf += s + 'z';
  }
  /** A flat shape, cut a hair unevenly. */
  block(pts, ink, j = .25) { const was = this.ink; this.flush(); this.ink = ink; this.poly(pts.map(([x, y]) => [x + this.rr(-j, j), y + this.rr(-j, j)])); this.flush(); this.ink = was; return this; }
  ribbon(pts, w, { tin = .18, tout = .28, lift = .28 } = {}) {
    const n = pts.length; if (n < 2) return;
    const L = [0]; for (let i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const tot = L[n - 1] || 1, off = this.r() * 50, l = [], r = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const s = L[i] / tot, k = Math.min(1, (s + .04) / tin) * Math.min(1, (1.04 - s) / tout);
      const hw = .5 * w * (lift + (1 - lift) * k) * (.82 + .36 * noise(off + L[i] * .09));
      l.push([pts[i][0] + nx * hw, pts[i][1] + ny * hw]); r.push([pts[i][0] - nx * hw, pts[i][1] - ny * hw]);
    }
    this.poly(l.concat(r.reverse()));
  }
  /** A hand-pulled line: it wanders a little and is never ruled. */
  pull(x0, y0, x1, y1, w = 1, wander = .5, o = {}) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy); if (L < .4) return;
    const seg = L < 9 ? 2 : Math.min(30, Math.ceil(L / 16) + 1), nx = -dy / L, ny = dx / L, ph = this.r() * 90, amp = wander * Math.min(1, L / 30), pts = [];
    for (let i = 0; i <= seg; i++) { const t = i / seg, q = (noise(ph + t * L * .03) - .5) * 2 * amp + (noise(ph * 2 + t * L * .11) - .5) * amp * .5; pts.push([x0 + dx * t + nx * q, y0 + dy * t + ny * q]); }
    this.ribbon(pts, w, o);
  }
  outline(pts, w = 2, close = true, over = 1) {
    const n = pts.length, m = close ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = pts[i], b = pts[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, oa = over * this.r(), ob = over * this.r();
      this.pull(a[0] - ux * oa, a[1] - uy * oa, b[0] + ux * ob, b[1] + uy * ob, w, .45, { lift: .6 });
    }
  }
  /** Parallel strokes across a shape wherever tone clears th. */
  hatch(pts, tone, ang, gap, th, w = 1, wander = .35) {
    const ca = Math.cos(ang), sa = Math.sin(ang), n = pts.length, across = pts.map(([x, y]) => -x * sa + y * ca), along = pts.map(([x, y]) => x * ca + y * sa), max = Math.max(...across);
    for (let c = Math.min(...across) + gap * this.rr(.2, .8); c < max; c += gap * this.rr(.82, 1.18)) {
      const hits = [];
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = across[i], b = across[j]; if ((a <= c && b > c) || (b <= c && a > c)) hits.push(along[i] + ((c - a) / (b - a)) * (along[j] - along[i])); }
      hits.sort((p, q) => p - q);
      for (let h = 0; h + 1 < hits.length; h += 2) {
        const t0 = hits[h] + this.rr(-.6, 1.4), t1 = hits[h + 1] - this.rr(-.6, 1.4), thj = th + this.rr(-.06, .06); if (t1 - t0 < 1) continue;
        let run = 0, open = false, acc = 0, cnt = 0;
        for (let t = t0; ; t += 4) {
          const tt = Math.min(t, t1), v = tone(tt * ca - c * sa, tt * sa + c * ca), on = v > thj;
          if (on) { if (!open) { open = true; run = tt; acc = cnt = 0; } acc += v - thj; cnt++; }
          if ((!on || tt >= t1) && open) { if (tt - run > 1.5) this.pull(run * ca - c * sa, run * sa + c * ca, tt * ca - c * sa, tt * sa + c * ca, w * (.75 + Math.min(1, (acc / cnt) * 2.2) * .7), wander); open = false; }
          if (tt >= t1) break;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- outlines from path data
function segments(d) {
  const tk = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g), subs = []; let i = 0, c = '', x = 0, y = 0, sx = 0, sy = 0, cur = null;
  const num = () => +tk[i++], add = (pts, line) => cur.push({ pts, line });
  while (i < tk.length) {
    if (/[a-zA-Z]/.test(tk[i])) c = tk[i++];
    const rel = c === c.toLowerCase(), ox = rel ? x : 0, oy = rel ? y : 0, C = c.toUpperCase(), p = [x, y];
    if (C === 'M') { x = ox + num(); y = oy + num(); sx = x; sy = y; cur = []; cur.closed = false; subs.push(cur); c = rel ? 'l' : 'L'; continue; }
    if (C === 'Z') { if (Math.hypot(x - sx, y - sy) > .05) add([p, [sx, sy]], true); cur.closed = true; x = sx; y = sy; continue; }
    if (C === 'L') { x = ox + num(); y = oy + num(); add([p, [x, y]], true); } else if (C === 'H') { x = ox + num(); add([p, [x, y]], true); } else if (C === 'V') { y = oy + num(); add([p, [x, y]], true); }
    else if (C === 'C') { const a = [ox + num(), oy + num()], b = [ox + num(), oy + num()], e = [ox + num(), oy + num()]; const pts = []; for (let k = 0; k <= 8; k++) { const t = k / 8, u = 1 - t; pts.push([0, 1].map((q) => u * u * u * p[q] + 3 * u * u * t * a[q] + 3 * u * t * t * b[q] + t * t * t * e[q])); } [x, y] = e; add(pts, false); }
    else if (C === 'A') { // the rides only use half circles
      const r = num(); num(); num(); num(); const sweep = num(); const ex = ox + num(), ey = oy + num(), cx = (x + ex) / 2, cy = (y + ey) / 2, R = Math.max(r, Math.hypot(ex - x, ey - y) / 2), a0 = Math.atan2(y - cy, x - cx), pts = [];
      for (let k = 0; k <= 12; k++) { const a = a0 + (sweep ? 1 : -1) * Math.PI * k / 12; pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); } x = ex; y = ey; add(pts, false);
    } else throw new Error('path command ' + c);
  }
  return subs;
}
const ring = (cx, cy, r, a0 = 0, a1 = Math.PI * 2, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

/** Recut a small flat drawing (the rides) in the same hand. Wheels, bell and riders pass through, so they still move. */
export function etchSvg(inner, seed, shade) {
  const e = new Etch(seed, 20); let html = '';
  const spill = () => { const s = e.svg(); if (e.out.length) html += s; e.out = []; };
  for (const [tag] of inner.matchAll(/<g class="rider[^]*?<\/g><\/g>|<g class="(?:wheel|bell)[^]*?<\/g>|<path[^>]*\/>|<circle[^>]*\/>/g)) {
    if (tag.startsWith('<g')) { spill(); html += tag; continue; }
    const at = (n) => (new RegExp(`[ ;"]${n}[:=]"?((?:var\\([^)]*\\)|[^";])+)`).exec(tag) || [])[1];
    const fill = at('fill'), stroke = at('stroke') || '#161616', w = +(at('stroke-width') || 1.6);
    const subs = tag.startsWith('<circle') ? [Object.assign([{ pts: ring(+at('cx'), +at('cy'), +at('r'), -1, Math.PI * 2 - .7, 18), line: false }], { closed: true })] : segments(at('d'));
    if (fill && fill !== 'none') for (const s of subs) e.block(s.flatMap((g, i) => (i ? g.pts.slice(1) : g.pts)), fill, .08);
    e.use(stroke);
    for (const s of subs) for (const g of s) { if (g.line) { const [a, b] = g.pts; e.pull(...a, ...b, w * 1.08, .16, { lift: .62, tin: .1, tout: .14 }); } else e.ribbon(g.pts, w * 1.08, { lift: .72 }); }
    e.use('#161616');
  }
  if (shade) { shade(e); spill(); }
  spill();
  return html;
}

// ---------------------------------------------------------------- the plate
// Cut in layers, back to front, so the clouds can drift and the water can rise and fall on its own.
// One light: the sun in the middle. San Francisco is in shade on its left, London on its right.
export function footerPlate({ bg = '#ff5c00', line = '#161616', light = '#fafaf5' } = {}) {
  const e = new Etch(1926), SUN = [760, 250], R = 150, ROAD = 352;
  const bez = (p, n = 14) => { const o = []; for (let s = 0; s + 3 < p.length; s += 3) for (let k = s ? 1 : 0; k <= n; k++) { const t = k / n, u = 1 - t; o.push([0, 1].map((q) => u * u * u * p[s][q] + 3 * u * u * t * p[s + 1][q] + 3 * u * t * t * p[s + 2][q] + t * t * t * p[s + 3][q])); } return o; };
  const at = (c) => (x) => { let i = 1; while (i < c.length - 1 && c[i][0] < x) i++; const a = c[i - 1], b = c[i]; return a[1] + (b[1] - a[1]) * clamp((x - a[0]) / (b[0] - a[0] || 1)); };
  const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

  // sun: a disc of paper, ruled by hand, the lines swelling as they sink
  const a0 = Math.asin((ROAD - SUN[1]) / R);
  e.block(ring(...SUN, R, Math.PI - a0, Math.PI * 2 + a0, 70), light, .3);
  for (let y = 214, i = 0; y < ROAD - 2; i++) {
    const t = clamp((y - 214) / 136), hw = Math.sqrt(R * R - (y - SUN[1]) ** 2) - 2, w = .6 + t * 2.7; let x = SUN[0] - hw - 1 + e.rr(0, 10 - 8 * t); const end = SUN[0] + hw + 1 - e.rr(0, 10 - 8 * t);
    while (x < end) { let q = t > .75 ? end : x + e.rr(60, 260) * (1 + t * 2); if (end - q < 40) q = end; e.pull(x, y, q, y + e.rr(-.4, .4), w, .55, { tin: .08, tout: .1, lift: .25 }); x = q + e.rr(4, 10); }
    y += 8.2 - t * 1.6;
  }
  e.ribbon(ring(...SUN, R, Math.PI - a0, Math.PI * 1.52, 34), 2.7, { lift: .55 }); e.ribbon(ring(...SUN, R + .3, Math.PI * 1.49, Math.PI * 2 + a0, 34), 2.7, { lift: .55 });

  // clouds: three lobes over a flat foot, shade gathering on the side away from the sun
  const puff = (x, y, s) => {
    const L = [[14, 14, 14], [44, 22, 24], [82, 17, 18], [106, 12, 12]].map(([a, b, r]) => [x + a * s, y - b * s, r * s]);
    const X0 = x, X1 = x + 118 * s; const top = (q) => Math.min(...L.map(([a, b, r]) => (Math.abs(q - a) < r ? b - Math.sqrt(r * r - (q - a) ** 2) : y)));
    const c = []; for (let q = X0; q <= X1; q += 1.5) c.push([q, Math.min(y, top(q))]);
    const f = L[0], g = L[3], foot0 = ring(...f, Math.PI * .5, Math.PI, 8), foot1 = ring(...g, 0, Math.PI * .5, 8);
    e.block([...foot0, ...c.slice(1, -1), ...foot1], light, .1);
    e.ribbon(ring(...f, Math.PI * .46, Math.PI * 1.12, 10), 2.4, { lift: .6 }); e.ribbon(ring(...g, -Math.PI * .12, Math.PI * .54, 10), 2.4, { lift: .6 });
    for (const [a, b, r] of L) { const arc = ring(a, b, r, Math.PI * .86, Math.PI * 2.14, 30).filter(([q, v]) => v <= y && v <= top(q) + .6); if (arc.length > 2) e.ribbon(arc, 2.5, { lift: .35 }); }
    e.pull(f[0] - 4 * s, y, g[0] + 4 * s, y + .3, 2.5, .6, { lift: .5 });
    const side = x < SUN[0] ? -1 : 1;
    for (const [a, b, r] of L.slice(0, 3)) for (let k = 0; k < 4; k++) { const rr = r * (.74 - k * .17), m = side < 0 ? Math.PI * .95 : Math.PI * .05; const arc = ring(a, b, rr, m - .75 + k * .06, m + .62 - k * .1, 8).filter(([, v]) => v < y - 2); if (arc.length > 3) e.ribbon(arc, 1.15 - k * .12); }
  };
  const sun = e.lift(), clouds = [[192, 150, 1.04], [1066, 120, .86], [548, 90, .68]].map((c) => { puff(...c); return e.lift(); });

  // hills: strokes fall from the ridge and gather on the slopes that turn from the sun
  const hill = (pts, sunward) => {
    const c = bez(pts, 20), h = at(c), X0 = c[0][0], X1 = c[c.length - 1][0];
    e.block([...c, [X1, ROAD], [X0, ROAD]], bg, 0);
    for (const [gap, th, lean, w] of [[6.2, .2, -.5, 1.25], [7.6, .6, .62, .95]]) for (let x = X0 - 90; x < X1 + 90; x += gap * e.rr(.75, 1.25)) {
      let run = [], q = x, y = h(clamp(x, X0, X1)) + e.rr(1, 4), bend = lean; const tuft = th < .5 ? e.rr(4, 24) : 0;
      const spill = () => { if (run.length > 2) e.ribbon(run, w * e.rr(.85, 1.2)); run = []; };
      for (; y < ROAD - 1; y += 5 * Math.cos(bend), q += 5 * Math.sin(bend) * -sunward) {
        bend = lean * (1 - (y - h(clamp(q, X0, X1))) * .0035);
        if (q < X0 || q > X1 || y < h(q) + 1) { spill(); continue; }
        const sl = (h(Math.min(X1, q + 6)) - h(Math.max(X0, q - 6))) / 12, tone = .46 - clamp(sl * sunward * 1.5, -.34, .34) + clamp((y - h(q)) / 130) * .12 + (noise(q * .021) - .5) * .22 + (y - h(q) < tuft ? .3 : 0);
        if (tone > th) run.push([q, y]); else spill();
      }
      spill();
    }
    for (let i = 0; i < c.length - 1;) { const j = Math.min(c.length - 1, i + 16 + Math.floor(e.rr(0, 14))); e.ribbon(c.slice(Math.max(0, i - 1), j + 1), 2.5, { lift: .45, tin: .12, tout: .16 }); i = j; }
  };
  hill([[-10, 280], [40, 262], [90, 250], [150, 262], [200, 272], [230, 240], [290, 236], [340, 232], [380, 260], [430, 270], [470, 278], [500, 300], [520, 352]], 1);
  hill([[1180, 300], [1186, 292], [1192, 284], [1200, 280], [1280, 272], [1360, 250], [1450, 256]], -1);

  // Golden Gate
  const quad = (a, b, c, n = 26) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [0, 1].map((q) => u * u * a[q] + 2 * u * t * b[q] + t * t * c[q]); });
  const L1 = quad([-60, 262], [62, 232], [97, 100]), L2 = quad([123, 100], [170, 244], [352, 308]), DECK = 312;
  for (const c of [L1, L2]) { const h = at(c); for (let x = Math.max(-8, c[0][0] + 6); x < Math.min(340, c[c.length - 1][0] - 4); x += 10.5) { e.pull(x - 1, h(x) + 1, x - 1, DECK, 1.05, .3, { tin: .05, tout: .06, lift: .5 }); } }
  for (const c of [L1, L2]) { e.ribbon(c, 3.4, { lift: .75 }); e.ribbon(c.map(([x, y]) => [x + (c === L1 ? -3.4 : 3.4), y - 2.6]), 1, { lift: .4 }); }
  e.block(box(-12, DECK, 362, 12), bg, 0); e.pull(-12, DECK, 350, DECK, 3, .4, { lift: .8 }); e.pull(-12, DECK + 11, 350, DECK + 11, 2, .4, { lift: .8 });
  for (let x = -12; x < 346; x += 9) { e.pull(x, DECK + 10.5, x + 4.5, DECK + 2, .95, .1, { lift: .7 }); e.pull(x + 4.5, DECK + 2, x + 9, DECK + 10.5, .95, .1, { lift: .7 }); }
  // the tower steps in as it climbs; its sunward edge catches the light
  const steps = [[ROAD, 260, 15], [260, 212, 13.5], [212, 164, 12], [164, 92, 10.5]];
  for (const s of [-1, 1]) for (const [y1, y0, w] of steps) { const x = 110 + s * 13 + (s < 0 ? -w : 0); e.block(box(x, y0, w, y1 - y0), line, .3); e.use(bg); e.pull(x + w * .68, y0 + 4, x + w * .68, y1 - 3, 1.7, .3, { lift: .4 }); e.pull(x + w * .42, y0 + 9, x + w * .42, y1 - 8, .8, .3); e.use(line); }
  for (const [y, h] of [[104, 13], [158, 11], [206, 11], [254, 12]]) { e.block(box(96, y, 28, h), line, .3); e.use(bg); for (let k = 0; k < 4; k++) e.pull(99 + k * 7, y + 3, 99 + k * 7, y + h - 2, 1.1, .1); e.use(line); }
  for (const y of [ROAD - 4]) { for (const [a, b] of [[98, 122], [122, 98]]) e.pull(a, y, b, DECK + 15, 2, .3); }
  for (const s of [-1, 1]) e.block(box(110 + s * 18.5 - 3, 86, 6, 8), line, .2);

  // the Pyramid: floors, not stripes; its left face stands in its own shade
  const tip = [238, 128], bl = [210, ROAD], br = [266, ROAD], edge = [246, ROAD], X = (b, y) => tip[0] + (b[0] - tip[0]) * (y - tip[1]) / (ROAD - tip[1]);
  e.block([[238, 108], [270, ROAD], [206, ROAD]], bg, 0);
  for (let y = 142, i = 0; y < ROAD - 3; y += 5.1, i++) { e.pull(X(bl, y) + .5, y, X(edge, y) - .6, y + e.rr(-.2, .2), 2.15, .2, { lift: .6 }); const a = X(edge, y) + 1.5, b = X(br, y) - .5; if (b - a > 2 && i % 2) e.pull(a, y, b, y - .6, 1.05, .15); }
  for (const b of [bl, edge, br]) e.pull(tip[0] + (b === edge ? .4 : 0), tip[1], b[0], b[1], b === edge ? 1.5 : 2.5, .4, { lift: .5 });
  for (const s of [-1, 1]) { const b = s < 0 ? bl : br; e.block([[X(b, 204), 204], [X(b, 204) + s * 5, 209], [X(b, 300) + s * 3, 300], [X(b, 300), 300]], s < 0 ? line : bg, .2); e.outline([[X(b, 204), 204], [X(b, 204) + s * 5, 209], [X(b, 300) + s * 2.5, 300]], 1.7, false, .6); }
  e.block([[238, 102], [241.4, 136], [234.6, 136]], line, .15);

  // terraces: brick laid in courses, thicker in the shade
  const house = (x, y, w, win) => {
    e.block(box(x - 4, y - 4, w + 8, ROAD - y + 4), bg, 0);
    for (let q = y + 11, i = 0; q < ROAD - 2; q += 5.3, i++) for (let p = x + (i % 2 ? 1 : 6); p < x + w - 2;) { const len = e.rr(7, 11), t = (p - x) / w, n = noise(p * .06 + q * .09 + x); if (n + t * .55 > .52) e.pull(p, q, Math.min(p + len, x + w - 1), q + e.rr(-.3, .3), .9 + t * .95, .12, { lift: .5 }); p += len + 2.6; }
    e.hatch(box(x + w * .8, y + 8, w * .2 - 1, ROAD - y - 10), () => .6, 1.05, 3.6, .2, .95);
    e.hatch(box(x + 1, y + 6, w - 2, 7), () => .7, 1.1, 2.9, .2, 1.1);
    for (const [cx, cy, cw, ch] of win) {
      e.block(box(cx - 2, cy - 2, cw + 4, ch + 5), bg, 0); e.block(box(cx, cy, cw, ch), light, .25);
      e.hatch([[cx + cw * .35, cy], [cx + cw, cy], [cx + cw, cy + ch * .52]], () => .6, .95, 2.5, .2, .9);
      e.pull(cx, cy + ch * .5, cx + cw, cy + ch * .5, 1.5, .1, { lift: .7 }); e.pull(cx + cw / 2, cy, cx + cw / 2, cy + ch, 1.1, .1, { lift: .7 });
      e.outline(box(cx, cy, cw, ch), 2, true, .6); e.pull(cx - 3, cy + ch + 2, cx + cw + 3, cy + ch + 2, 2.4, .2, { lift: .5 });
    }
    e.pull(x, y + 4, x, ROAD, 2.5, .4, { lift: .6 }); e.pull(x + w, y + 4, x + w, ROAD, 2.8, .4, { lift: .6 });
    e.block(box(x - 2.5, y, w + 5, 6), line, .3); e.use(bg); e.pull(x, y + 3.6, x + w, y + 3.6, .9, .2); e.use(line);
    const c = x + w - 21; e.block(box(c, y - 18, 13, 19), line, .3); e.block(box(c - 1.5, y - 20, 16, 3.4), line, .2); e.use(bg); e.pull(c + 3, y - 15, c + 3, y - 2, 1.6, .2); e.use(line);
    for (const p of [1, 7.2]) e.block([[c + p, y - 20], [c + p + .7, y - 26.5], [c + p + 4, y - 26.5], [c + p + 4.6, y - 20]], line, .15);
  };
  house(1150, 262, 64, [[1162, 280, 14, 22], [1190, 280, 14, 22], [1162, 314, 14, 22], [1190, 314, 14, 22]]);
  house(1214, 250, 58, [[1226, 268, 11, 22], [1251, 268, 11, 22], [1226, 302, 11, 22], [1251, 302, 11, 22]]);
  house(1272, 268, 62, [[1284, 286, 13, 22], [1311, 286, 13, 22], [1284, 320, 13, 22], [1311, 320, 13, 22]]);

  // Elizabeth Tower
  e.block([[1328, ROAD], [1328, 180], [1322, 176], [1322, 100], [1352, 30], [1382, 100], [1382, 176], [1376, 180], [1376, ROAD]], bg, 0);
  for (const [x, w] of [[1336.5, 1], [1341, .8], [1346, .8], [1352, .9], [1358, 1.1], [1362.5, 1.3], [1367, 1.5]]) e.pull(x, 182, x, ROAD, w, .25, { tin: .03, tout: .04, lift: .6 });
  e.hatch(box(1357, 182, 14, 168), () => .7, .6, 4.6, .2, 1.05); e.hatch(box(1364, 182, 8, 168), () => .7, -.7, 5, .2, 1);
  for (let y = 192; y < 340; y += 25.5) { e.block(box(1342.5, y, 19, 17), bg, 0); for (const x of [1344, 1349.6, 1355.2]) e.block([[x, y + 15], [x, y + 4], [x + 2, y], [x + 4, y + 4], [x + 4, y + 15]], line, .15); e.pull(1333, y + 19.6, 1371, y + 19.6, 1.7, .2, { lift: .7 }); }
  e.pull(1332, 180, 1332, ROAD, 2.5, .3, { lift: .7 }); e.pull(1372, 180, 1372, ROAD, 3, .3, { lift: .7 });
  e.block(box(1326, 134, 52, 45), line, .3); e.use(bg); e.outline(box(1329.5, 137.5, 45, 38), 1, true, 0); for (const [a, b] of [[1331, 139], [1373, 139], [1331, 174], [1373, 174]]) for (let k = 0; k < 3; k++) e.pull(a + (a < 1352 ? k * 2.6 : -k * 2.6), b + (b < 150 ? 1 : -1), a + (a < 1352 ? k * 2.6 : -k * 2.6), b + (b < 150 ? 8 - k * 2.4 : -8 + k * 2.4), .9, .1); e.use(line);
  e.block(ring(1352, 156, 17.2, 0, Math.PI * 2, 36), light, .1); e.ribbon(ring(1352, 156, 14.2, -.6, Math.PI * 2 - .4, 34), 1.5, { lift: .7 });
  for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; e.pull(1352 + Math.cos(a) * 10.2, 156 + Math.sin(a) * 10.2, 1352 + Math.cos(a) * 12.8, 156 + Math.sin(a) * 12.8, k % 3 ? 1 : 1.9, 0, { lift: .9 }); }
  e.pull(1352, 157.5, 1352, 146.4, 1.8, 0, { lift: .6 }); e.pull(1350.6, 155.2, 1358.6, 160.4, 2.3, 0, { lift: .6 });
  e.block(box(1329, 104, 46, 31), line, .25); for (const x of [1333.2, 1342.6, 1352, 1361.4]) { const a = [[x, 132], [x, 115], [x + 3.7, 108.5], [x + 7.4, 115], [x + 7.4, 132]]; e.block(a, bg, .1); for (let k = 0; k < 4; k++) e.pull(x + 1, 118 + k * 3.8, x + 6.6, 118 + k * 3.8, 1.2, .1); }
  e.block([[1326, 104], [1352, 42], [1378, 104]], line, .25); e.use(bg); for (const [a, b] of [[1334, .95], [1341, 1.2], [1348, 1.3]]) e.pull(1352 - (1352 - a) * .28, 58, a, 100, b, .2); e.pull(1356, 76, 1362, 99, .8, .2); e.use(line);
  for (const x of [1327.5, 1376.5]) { e.block([[x - 2, 104], [x, 86], [x + 2, 104]], line, .1); }
  e.pull(1352, 46, 1352, 24, 2.4, .1, { lift: .5 }); e.block(ring(1352, 24, 2.8, 0, Math.PI * 2, 10), line, .1);

  // the road of newsprint
  e.block(box(-12, ROAD, 1464, 32), light, 0);
  for (const [y, w] of [[ROAD, 3.2], [ROAD + 32, 3.2]]) for (let x = -12; x < 1452;) { const n = Math.min(1456, x + e.rr(260, 420)); e.pull(x - 5, y, n, y, w, .5, { tin: .02, tout: .025, lift: .55 }); x = n; }
  for (const y of [ROAD + 5.4, ROAD + 26.8]) for (let x = -8; x < 1450; x += 5.4) e.pull(x, y + e.rr(-.2, .2), x + e.rr(1.5, 2.2), y, 1.5, 0, { lift: .8 });

  const land = e.lift(), water = ['', ''];

  // water: the sun comes back up through it, and the two towers go down into it
  for (let y = 393, i = 0; y < 492; y += 7.4 + i * .28, i++) {
    const t = i / 8;
    for (let x = -30 + e.rr(0, 30); x < 1450;) {
      const len = e.rr(26, 120) * (1 - t * .2), mid = x + len / 2, sun = Math.abs(mid - SUN[0]) < 150 - t * 70, tower = Math.abs(mid - 110) < 26 || Math.abs(mid - 1352) < 30, l = sun ? len * .62 : tower ? len * .5 : len, ph = e.r() * 9, n = 7, amp = .5 + t * .9;
      const pts = Array.from({ length: n + 1 }, (_, k) => [x + l * k / n, y + Math.sin(ph + k * .9) * amp]);
      e.use(sun && i % 2 === 0 | (sun && e.r() < .45) ? light : line); e.ribbon(pts, (1.3 + t * 1.5) * (tower ? 1.5 : 1) * (sun ? 1.25 : 1), { tin: .35, tout: .45, lift: .12 });
      x += l + e.rr(8, sun || tower ? 12 : 34);
    }
    water[i % 2] += e.lift();   // every other row moves the other way
  }
  const sheet = (x, w, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} 0 ${w} 500" width="${w}" height="500">${inner}</svg>`;
  return { land: sheet(0, 1440, sun + land), clouds, water: water.map((w) => sheet(-20, 1480, w)) };
}
