// The desk: a sheet of crumpled, smoothed-out newsprint under a slowly moving window light.
// Importing this module starts it. It injects one fixed, aria-hidden layer at z-index -1 and its own styles.
//
// WebGL path: the crumple (facet normals + creases) is baked once per size into a texture; each frame is
// one textured quad lit by a light that drifts, ~30 fps, capped resolution. No WebGL: three pre-lit tiles
// crossfaded by compositor-only opacity animations. Static under reduced motion or when the user turns it off.

const CLOCK = 'corgi-times:desk-clock', PREF = 'corgi-times:motion';
const FPS = 30, MAX_DPR = 2, MAX_PX = 2.6e6, MARGIN = 180; // CSS px of extra sheet below the fold, for scroll drift
const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} } };
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

const reduceMQ = /[?&]motion=reduce/.test(location.search) ? { matches: true, addEventListener() {} } : matchMedia('(prefers-reduced-motion: reduce)');
let userOff = ls.get(PREF) === 'off';
const moving = () => !reduceMQ.matches && !userOff && !document.hidden;

// ---------------------------------------------------------------- clock (continues across pages)
let clock0 = 0, clockAt = performance.now(), running = false;
try { const c = JSON.parse(ss.get(CLOCK) || 'null'); if (c && isFinite(c.t)) clock0 = c.t + Math.min(Math.max(0, (Date.now() - c.at) / 1000), 3); } catch {}
const now = () => clock0 + (running ? (performance.now() - clockAt) / 1000 : 0);
function setRunning(on) { if (on === running) return; clock0 = now(); clockAt = performance.now(); running = on; }
function saveClock() { ss.set(CLOCK, JSON.stringify({ t: now(), at: Date.now() })); }

// ---------------------------------------------------------------- element + styles
const style = document.createElement('style');
style.textContent = `
.desk-bg{position:fixed;left:0;top:0;width:100vw;height:100vh;height:100lvh;z-index:-1;pointer-events:none;overflow:hidden;contain:strict}
.desk-bg>canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;opacity:0;transition:opacity 1.2s ease}
.desk-bg>canvas.on{opacity:1}
.desk-bg>i{position:absolute;inset:0;background-size:var(--desk-tile) var(--desk-tile);opacity:0;will-change:opacity;animation:desk-fade 27s linear infinite}
.desk-bg>i:nth-child(1){opacity:1;animation:none}
.desk-bg>i:nth-child(2){animation-delay:calc(var(--desk-t,0s) * -1)}
.desk-bg>i:nth-child(3){animation-delay:calc(var(--desk-t,0s) * -1 - 13.5s)}
.desk-bg.still>i{animation-play-state:paused}
@keyframes desk-fade{0%,100%{opacity:0}25%,50%{opacity:1}75%{opacity:0}}`;
document.head.append(style);
const host = document.createElement('div');
host.className = 'desk-bg';
host.setAttribute('aria-hidden', 'true');
// arriving from another page of the site: start from the picture it left, then let the live one take over
try { const p = JSON.parse(ss.get('corgi-times:desk-pic') || 'null'); if (p && p.w === innerWidth && p.h === innerHeight && Date.now() - p.at < 4000) host.style.background = `0 0 / 100% 100% no-repeat url(${p.src})`; } catch {}
const mount = () => document.body.prepend(host);
if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount, { once: true });

function baseColour() {
  const probe = (el) => { try { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(el).backgroundColor); return m && (m[4] === undefined || +m[4] > 0.5) ? [m[1] / 255, m[2] / 255, m[3] / 255] : null; } catch { return null; } };
  return (document.body && probe(document.body)) || probe(document.documentElement) || [0xe6 / 255, 0xe5 / 255, 0xdf / 255];
}

// ---------------------------------------------------------------- shaders
const VS = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
// Bake: crumpled sheet as three layers of Voronoi facets (each a tilted plane), creases along the cell borders
// (ridge or valley at random), and a slow undulation. Output: slope x/y (scaled) and a crease-valley term.
const BAKE = HEAD + `
uniform vec2 uRes; uniform float uDpr; uniform float uSS;
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
// returns slope (xy) and valley darkening (z)
vec3 layer(vec2 p,float cs,float tilt,float crease,float cw,float seed,float rot,vec2 stretch){
  float c=cos(rot),s=sin(rot);mat2 R=mat2(c,-s,s,c);
  vec2 q=(R*p)/cs*stretch; vec2 n=floor(q),f=fract(q);
  float md=8.;vec2 mr=vec2(0.),mg=vec2(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(float(i),float(j));vec2 r=g+h22(n+g+seed)-f;float d=dot(r,r);if(d<md){md=d;mr=r;mg=g;}}
  float bd=8.;vec2 bn=vec2(0.);vec2 oid=vec2(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=mg+vec2(float(i),float(j));vec2 r=g+h22(n+g+seed)-f;vec2 dr=r-mr;if(dot(dr,dr)>1e-5){vec2 nn=normalize(dr);float d=dot(.5*(mr+r),nn);if(d<bd){bd=d;bn=nn;oid=n+g;}}}
  vec2 id=n+mg;
  vec2 slope=(h22(id*1.37+seed+7.1)-.5)*2.*tilt;                    // the facet: a tilted plane
  float sgn=h12(id+oid+seed*.71)<.55?-1.:1.;                         // valley or ridge, same seen from either side
  float dpx=bd*cs/length(stretch);                                   // px to the border (approx)
  float k=exp(-dpx/cw)*smoothstep(.25,.85,h12(id+oid+seed*1.31));  // not every border is a sharp crease
  vec2 b2=bn*stretch;vec2 dir=vec2(c*b2.x-s*b2.y,s*b2.x+c*b2.y);    // border normal back in screen space (R transposed)
  slope+=sgn*crease*k*normalize(dir);                              // toward the border the sheet rises (ridge) or sinks (valley)
  return vec3(slope, sgn<0.?k*crease:0.);
}
`;
const BAKE_SRC = BAKE + `
vec2 vn(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
  float a=h12(i),b=h12(i+vec2(1,0)),c=h12(i+vec2(0,1)),d=h12(i+vec2(1,1));
  vec2 du=6.*f*(1.-f);return vec2((b-a+(a-b-c+d)*u.y)*du.x,(c-a+(a-b-c+d)*u.x)*du.y);}
// long creases: finite straight folds that run across many facets
vec3 folds(vec2 p,float cs,float seed){
  vec2 n=floor(p/cs);vec3 acc=vec3(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)for(int m=0;m<2;m++){
    vec2 id=n+vec2(float(i),float(j));float fm=float(m);
    vec2 h=h22(id*3.1+fm*7.7+seed);vec2 c=(id+h)*cs;
    float ang=h12(id+fm*3.3+seed)*6.2832;vec2 dir=vec2(cos(ang),sin(ang));vec2 nn=vec2(-dir.y,dir.x);
    float len=cs*(.6+h.x*1.1);vec2 d=p-c;float al=dot(d,dir),ac=dot(d,nn);
    float fade=1.-smoothstep(len*.3,len*.5,abs(al));
    float sg=h.y<.55?-1.:1.;float e=exp(-abs(ac)/1.5);
    acc.xy+=sg*fade*nn*sign(ac)*(-.13*e-.03*exp(-abs(ac)/90.));
    acc.z+=sg<0.?fade*e*.12:0.;
  }
  return acc;
}
vec3 sheet(vec2 p){
  vec3 a=layer(p,200.,.07,.10,2.,3.,.35,vec2(1.,1.4));
  vec3 b=layer(p,80.,.04,.06,1.3,17.,1.4,vec2(1.3,1.));
  vec3 c=layer(p,31.,.016,.02,.9,41.,2.3,vec2(1.,1.3));
  vec3 f=folds(p,420.,5.);
  vec2 und=vn(p/260.+1.7)*.05+vn(p/90.+5.3)*.012;
  return vec3(a.xy+b.xy+c.xy+f.xy+und, a.z+b.z*.7+c.z*.4+f.z);
}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);                // device px, top-down
  vec3 acc=vec3(0.);float cnt=0.;
  for(int k=0;k<4;k++){
    if(float(k)>=uSS)break;
    float fk=float(k);vec2 o=uSS>1.5?vec2(mod(fk,2.)-.5,floor(fk/2.)-.5)*.5+vec2(floor(fk/2.)-.5,.5-mod(fk,2.))*.25:vec2(0.);
    acc+=sheet((px+o)/uDpr);cnt+=1.;
  }
  acc/=cnt;
  gl_FragColor=vec4(clamp(acc.xy*1.4+.5,0.,1.),clamp(acc.z*4.,0.,1.),1.);
}`;
// Frame: light the baked sheet from a point light that drifts like daylight from a window.
const FRAME = HEAD + `
uniform sampler2D uT; uniform vec2 uView; uniform vec2 uTex; uniform float uDrift; uniform float uDpr;
uniform vec3 uL; uniform vec3 uBase; uniform float uGain; uniform float uBreath;
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uView.y-gl_FragCoord.y);
  vec2 tp=px+vec2(0.,uDrift);
  vec4 t=texture2D(uT,vec2(tp.x,uTex.y-tp.y)/uTex);
  vec2 sl=(t.xy-.5)/1.4*uBreath;
  vec3 n=normalize(vec3(-sl,1.));
  vec3 P=vec3(px/uDpr,0.);
  vec3 L=normalize(uL-P);
  float I=dot(n,L)-L.z;
  float lum=1.+uGain*I-.03*t.z;
  vec3 col=uBase*lum+(h12(gl_FragCoord.xy)-.5)/255.;
  gl_FragColor=vec4(col,1.);
}`;

// ---------------------------------------------------------------- WebGL renderer
function makeGL() {
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return null;
  let soft = false;
  try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); soft = /swiftshader|llvmpipe|software|basic render/i.test(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ''); } catch {}
  let P = null, tex = null, fb = null, texW = 0, texH = 0, lost = false, dpr = 1, vw = 0, vh = 0, base = baseColour();
  // Shaders compile in the GPU process; with KHR_parallel_shader_compile we poll instead of blocking on the result.
  const par = gl.getExtension('KHR_parallel_shader_compile');
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = (fs) => { const p = gl.createProgram(); const v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, fs); gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); const u = {}; return { p, f, u: (n) => (u[n] ??= gl.getUniformLocation(p, n)) }; };
  const ready = (pr) => new Promise((res, rej) => {
    const check = () => {
      if (gl.isContextLost()) return rej(new Error('lost'));
      if (par && !gl.getProgramParameter(pr.p, par.COMPLETION_STATUS_KHR)) return setTimeout(check, 50);
      if (!gl.getProgramParameter(pr.p, gl.LINK_STATUS)) return rej(new Error(gl.getShaderInfoLog(pr.f) || gl.getProgramInfoLog(pr.p)));
      res();
    };
    check();
  });
  async function init() {
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const p = { bake: prog(BAKE_SRC), frame: prog(FRAME) };
    await ready(p.frame); await ready(p.bake);
    P = p; texW = texH = 0;
  }
  function bake() {
    if (!P) return;
    const r = host.getBoundingClientRect();
    vw = Math.max(1, r.width || innerWidth); vh = Math.max(1, r.height || innerHeight);
    dpr = Math.min(soft ? 1 : MAX_DPR, devicePixelRatio || 1);
    if (vw * vh * dpr * dpr > MAX_PX) dpr = Math.max(1, Math.sqrt(MAX_PX / (vw * vh)));
    const W = Math.round(vw * dpr), H = Math.round(vh * dpr), TH = Math.round((vh + MARGIN) * dpr);
    cv.width = W; cv.height = H;
    if (texW !== W || texH !== TH) {
      if (tex) gl.deleteTexture(tex); if (fb) gl.deleteFramebuffer(fb);
      tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, TH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.viewport(0, 0, W, TH);
      gl.useProgram(P.bake.p);
      gl.uniform2f(P.bake.u('uRes'), W, TH); gl.uniform1f(P.bake.u('uDpr'), dpr); gl.uniform1f(P.bake.u('uSS'), dpr < 1.5 && !soft ? 4 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      texW = W; texH = TH;
    }
    base = baseColour();
  }
  function draw(t) {
    if (lost || !P) return;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.useProgram(P.frame.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    const u = P.frame.u;
    gl.uniform1i(u('uT'), 0);
    gl.uniform2f(u('uView'), cv.width, cv.height); gl.uniform2f(u('uTex'), texW, texH);
    gl.uniform1f(u('uDpr'), dpr);
    gl.uniform1f(u('uDrift'), Math.min(MARGIN, Math.max(0, scrollY * 0.05)) * dpr);
    const L = light(t, vw, vh);
    gl.uniform3f(u('uL'), L[0], L[1], L[2]);
    gl.uniform3f(u('uBase'), base[0], base[1], base[2]);
    gl.uniform1f(u('uGain'), 0.42);
    gl.uniform1f(u('uBreath'), 1 + 0.12 * Math.sin(t * 0.7));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; R.onlost?.(); });
  cv.addEventListener('webglcontextrestored', () => { lost = false; init().then(() => { bake(); R.onrestored?.(); }, () => {}); });
  const R = { el: cv, init, bake, draw, isLost: () => lost, soft: () => soft };
  return R;
}

/** The light: a window-ish point light circling slowly above the sheet. CSS px. */
function light(t, w, h) {
  const d = Math.hypot(w, h);
  const a = t * 0.21 + 0.9 * Math.sin(t * 0.053) + 2.2;
  const r = d * (0.55 + 0.12 * Math.sin(t * 0.11));
  return [w * 0.5 + Math.cos(a) * r, h * 0.45 + Math.sin(a) * r * 0.7, d * (0.42 + 0.06 * Math.sin(t * 0.083 + 1))];
}

// ---------------------------------------------------------------- fallback: three pre-lit tiles, crossfaded on the compositor
function makeTiles() {
  const T = 512; // CSS px per tile
  const S = Math.round(T * Math.min(2, devicePixelRatio || 1));
  host.style.setProperty('--desk-tile', T + 'px');
  const layers = [0, 1, 2].map(() => { const i = document.createElement('i'); host.append(i); return i; });
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  // periodic voronoi layer (P cells across the tile): slope + crease
  const layer = (x, y, P, tilt, crease, cw, seed, gx, gy) => {
    const cs = S / P, qx = x / cs, qy = y / cs, nx = Math.floor(qx), ny = Math.floor(qy);
    let md = 9, m = null;
    const pts = [];
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const cx = nx + i, cy = ny + j, wx = ((cx % P) + P) % P, wy = ((cy % P) + P) % P;
      const px = cx + hash(wx, wy, seed), py = cy + hash(wx, wy, seed + 1);
      const d = (px - qx) ** 2 + (py - qy) ** 2; pts.push([px, py, wx, wy]);
      if (d < md) { md = d; m = pts[pts.length - 1]; }
    }
    let bd = 9, bx = 0, by = 0, o = null;
    for (const p of pts) {
      if (p === m) continue;
      const dx = p[0] - m[0], dy = p[1] - m[1], l = Math.hypot(dx, dy);
      const d = ((qx - (m[0] + p[0]) / 2) * -dx + (qy - (m[1] + p[1]) / 2) * -dy) / l;
      if (d < bd) { bd = d; bx = dx / l; by = dy / l; o = p; }
    }
    let sx = (hash(m[2], m[3], seed + 5) - 0.5) * 2 * tilt, sy = (hash(m[2], m[3], seed + 6) - 0.5) * 2 * tilt;
    const sg = hash(m[2] + o[2], m[3] + o[3], seed + 9) < 0.55 ? -1 : 1;
    const k = Math.exp(-(bd * cs) / (cw * S / T));
    sx += sg * crease * k * bx; sy += sg * crease * k * by;
    gx.v += sx; gy.v += sy; return sg < 0 ? k * crease : 0;
  };
  const nx = new Float32Array(S * S), ny = new Float32Array(S * S), vz = new Float32Array(S * S);
  let row = 0;
  const L = [[-0.5, -0.6, 0.62], [0.55, -0.35, 0.62], [-0.1, 0.6, 0.62]];
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 16));
  const finish = () => {
    const base = baseColour();
    L.forEach((l, k) => idle(() => {
      const c = document.createElement('canvas'); c.width = c.height = S;
      const g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
      const ll = Math.hypot(...l);
      for (let i = 0; i < S * S; i++) {
        const n = Math.hypot(nx[i], ny[i], 1);
        const I = (-nx[i] * l[0] - ny[i] * l[1] + l[2]) / n / ll - l[2] / ll;
        const lum = 1 + 0.42 * I - 0.03 * vz[i];
        d[i * 4] = base[0] * 255 * lum; d[i * 4 + 1] = base[1] * 255 * lum; d[i * 4 + 2] = base[2] * 255 * lum; d[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      c.toBlob((b) => { if (b) layers[k].style.backgroundImage = `url(${URL.createObjectURL(b)})`; });
    }));
  };
  const step = (dl) => {
    const t0 = performance.now();
    while (row < S && performance.now() - t0 < 10) {
      for (let x = 0; x < S; x++) {
        const gx = { v: 0 }, gy = { v: 0 };
        const i = row * S + x;
        let z = layer(x, row, 3, 0.085, 0.11, 2.2, 3, gx, gy);
        z += 0.7 * layer(x, row, 7, 0.05, 0.07, 1.4, 17, gx, gy);
        z += 0.4 * layer(x, row, 17, 0.022, 0.035, 0.9, 41, gx, gy);
        nx[i] = gx.v; ny[i] = gy.v; vz[i] = z;
      }
      row++;
    }
    if (row < S) idle(step); else finish();
  };
  step();
  return {
    sync() {
      host.style.setProperty('--desk-t', (now() % 27).toFixed(2) + 's');
      host.classList.toggle('still', !moving());
    },
  };
}

// ---------------------------------------------------------------- driver
let gl = null, tiles = null;
const timings = {};
/** Dev: setup timings in ms. */
/** Keep the current picture for the next page, so the desk never blinks while a paper opens. */
export function keepDesk() {
  if (!gl || gl.isLost()) return;
  try {
    gl.draw(now());
    const r = host.getBoundingClientRect(), c = document.createElement('canvas'), k = Math.min(1, 1100 / r.width);
    c.width = Math.round(r.width * k); c.height = Math.round(r.height * k);
    c.getContext('2d').drawImage(gl.el, 0, 0, c.width, c.height);
    ss.set('corgi-times:desk-pic', JSON.stringify({ w: innerWidth, h: innerHeight, at: Date.now(), src: c.toDataURL('image/jpeg', .82) })); saveClock();
  } catch {}
}
export const deskTimings = () => ({ ...timings, mode: tiles ? 'tiles' : gl ? 'webgl' : 'none' });
const forceGL = /[?&]desk=gl/.test(location.search);

let raf = 0, lastDraw = 0, lastSave = 0;
function frame(ts) {
  raf = 0;
  if (!gl || gl.isLost()) return;
  if (ts - lastDraw >= 1000 / FPS - 2) { lastDraw = ts; gl.draw(now()); }
  if (ts - lastSave > 2000) { lastSave = ts; saveClock(); }
  if (moving()) raf = requestAnimationFrame(frame);
}
function update() {
  setRunning(moving());
  if (tiles) { tiles.sync(); return; }
  if (!gl || gl.isLost()) return;
  if (running) { if (!raf) raf = requestAnimationFrame(frame); }
  else { if (raf) cancelAnimationFrame(raf); raf = 0; gl.draw(now()); }
}
function relayout() { if (gl && !gl.isLost()) { gl.bake(); gl.draw(now()); } }
function fallback() { gl?.el.remove(); gl = null; if (!tiles) tiles = makeTiles(); update(); }

// Everything heavy (context, compile, bake) waits until the page has loaded and painted.
async function start() {
  const tc = performance.now();
  try { gl = makeGL(); } catch { gl = null; }
  timings.context = Math.round(performance.now() - tc);
  // a software rasteriser would bake on the CPU in one long task: the chunked tile path is kinder there
  if (!gl || (gl.soft() && !forceGL)) { fallback(); return; }
  host.append(gl.el);
  const t0 = performance.now();
  try { await gl.init(); } catch { fallback(); return; }
  const t1 = performance.now();
  gl.onlost = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  gl.onrestored = () => update();
  relayout(); update();
  timings.compile = Math.round(t1 - t0); timings.bake = Math.round(performance.now() - t1);
  requestAnimationFrame(() => gl?.el.classList.add('on'));
  // the layer is 100lvh, so phone toolbars sliding in and out do not resize it; real resizes rebake
  let rt = 0, size = '';
  new ResizeObserver(() => {
    const r = host.getBoundingClientRect(), k = Math.round(r.width) + 'x' + Math.round(r.height) + '@' + devicePixelRatio;
    if (k === size) return; const first = !size; size = k;
    if (!first) { clearTimeout(rt); rt = setTimeout(relayout, 150); }
  }).observe(host);
  addEventListener('scroll', () => { if (!running && gl && !gl.isLost()) gl.draw(now()); }, { passive: true });
}
const later = () => (window.requestIdleCallback ? requestIdleCallback(start, { timeout: 600 }) : setTimeout(start, 60));
if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });

document.addEventListener('visibilitychange', () => { if (document.hidden) saveClock(); update(); });
addEventListener('pagehide', saveClock);
reduceMQ.addEventListener?.('change', () => { update(); syncButtons(); });

// ---------------------------------------------------------------- toggle
function syncButtons() {
  for (const b of document.querySelectorAll('.motion-btn')) {
    b.textContent = userOff ? 'Play background' : 'Pause background';
    b.setAttribute('aria-pressed', String(userOff));
    b.hidden = !!reduceMQ.matches;
  }
}
/** Turn the moving background on or off (remembered across visits). */
export function setMotion(on) {
  userOff = !on;
  ls.set(PREF, on ? 'on' : 'off');
  syncButtons(); update(); saveClock();
}
document.addEventListener('click', (e) => { const b = e.target.closest?.('.motion-btn'); if (b) { e.preventDefault(); setMotion(userOff); } });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncButtons, { once: true }); else syncButtons();
