// Front page: one city's papers at a time, in a two-column grid. Click one and it opens.
import { fitAll, fitsOf, fontsReady } from './fit.js';
import { keepDesk } from './desk.js';
import * as tex from './texture.js';
import { coverRect } from './sheet.js';

const stand = document.querySelector('.stand');
if (stand) boot();

function boot() {
  const reduce = /[?&]motion=reduce/.test(location.search) ? { matches: true } : matchMedia('(prefers-reduced-motion: reduce)');
  const drifts = [...stand.querySelectorAll('.drift')];
  const cities = [...document.querySelectorAll('.city')];
  const bar = document.querySelector('.city-bar');
  const eds = drifts.map((d) => d.dataset.ed);
  const fitted = new Set();
  let city = null;

  const fromUrl = () => { const c = new URLSearchParams(location.search).get('city'); return eds.includes(c) ? c : eds[0]; };
  const active = () => drifts.find((d) => d.dataset.ed === city);

  function moveBar() {
    const c = cities.find((x) => x.dataset.city === city);
    if (c && bar) bar.style.transform = `translateX(${c.offsetLeft}px) scaleX(${c.offsetWidth})`;
  }
  // text can only be fitted while it is visible, so each city is fitted the first time it shows
  function fit() {
    const d = active(), key = city;
    fontsReady.then(() => { if (key === city && !fitted.has(key)) { fitted.add(key); d.querySelectorAll('.fold .pg').forEach((p) => fitAll(p)); } });
  }
  function choose(ed, push) {
    if (ed === city) return;
    const first = city === null;
    city = ed;
    cities.forEach((c) => c.setAttribute('aria-current', String(c.dataset.city === ed)));
    drifts.forEach((d) => { d.hidden = d.dataset.ed !== ed; });
    moveBar(); fit();
    if (push) history.pushState(null, '', `?city=${ed}`);
    if (first || reduce.matches) return;
    const top = document.querySelector('.cities-bar').offsetTop;
    if (scrollY > top) scrollTo({ top });
    [...active().querySelectorAll('.paper')].slice(0, 6).forEach((p, i) => p.animate(
      [{ opacity: 0, transform: 'translateY(22px)' }, { opacity: 1, transform: 'none' }],
      { duration: 420, delay: i * 45, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' }));
  }
  cities.forEach((c) => c.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); choose(c.dataset.city, true);
  }));
  // ------------------------------------------------------------ the rides
  // The rule under the cities is a street: point at San Francisco and a cable car rolls up with the
  // corgi aboard, point at London and it is an open-top bus. Move on and it drives away.
  const street = document.querySelector('.street'), rides = {};
  document.querySelectorAll('.ride').forEach((el) => { rides[el.dataset.ride] = { el, on: false, run: 0 }; });
  const PARK = 22, WIDE = 150;
  function placeStreet() { const last = cities[cities.length - 1]; if (street && last) street.style.left = last.offsetLeft + last.offsetWidth + 'px'; }
  const xOf = (el) => new DOMMatrix(getComputedStyle(el).transform).m41;
  const spin = (r, dist, ms, easing) => r.el.querySelectorAll('.wheel').forEach((w) => w.animate([{ transform: 'rotate(0)' }, { transform: `rotate(${dist / 6}rad)` }], { duration: ms, easing }));
  function arrive(id) {
    const r = rides[id]; if (!r || r.on) return;
    const go = ++r.run, el = r.el; r.on = true;
    el.getAnimations().forEach((a) => a.cancel());
    el.style.visibility = 'visible'; el.style.transform = `translateX(${PARK}px)`;
    if (reduce.matches) return;
    const ms = 760, ease = 'cubic-bezier(.16,.72,.3,1)';
    el.animate([{ transform: `translateX(${-WIDE}px)` }, { transform: `translateX(${PARK}px)` }], { duration: ms, easing: ease });
    spin(r, PARK + WIDE, ms, ease);
    // it rocks on its brakes, and the corgi hops when it stops
    const svg = el.querySelector('svg'); svg.style.transformOrigin = '50% 100%';
    svg.animate([{ transform: 'skewX(0)' }, { transform: 'skewX(5deg)', offset: .35 }, { transform: 'skewX(-5deg)', offset: .72 }, { transform: 'skewX(1.5deg)', offset: .88 }, { transform: 'skewX(0)' }], { duration: ms + 240 });
    el.querySelectorAll('.rider').forEach((d, i) => d.animate([{ transform: 'none' }, { transform: 'translateY(-7px) rotate(-5deg)', offset: .3, easing: 'ease-in' }, { transform: 'none', offset: .58, easing: 'ease-out' }, { transform: 'translateY(-3px) rotate(3deg)', offset: .78, easing: 'ease-in' }, { transform: 'none' }], { duration: 620, delay: ms - 190 + i * 110, easing: 'ease-out' }));
    const bell = el.querySelector('.bell'); if (bell) { bell.style.cssText = 'transform-box:fill-box;transform-origin:50% 0'; bell.animate([0, 22, -18, 14, -8, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 560, delay: ms - 160 }); }
    return go;
  }
  function depart(id) {
    const r = rides[id]; if (!r || !r.on) return;
    const go = ++r.run, el = r.el, x = xOf(el); r.on = false;
    el.getAnimations().forEach((a) => a.cancel());
    if (reduce.matches) { el.style.visibility = 'hidden'; return; }
    const end = street.clientWidth + 10, ms = Math.min(1500, 520 + (end - x) * 1.1), ease = 'cubic-bezier(.5,0,.8,.55)';
    spin(r, end - x, ms, ease);
    el.animate([{ transform: `translateX(${x}px)` }, { transform: `translateX(${end}px)` }], { duration: ms, easing: ease, fill: 'forwards' })
      .finished.then(() => { if (r.run === go) el.style.visibility = 'hidden'; }, () => {});
  }
  function hop(c) {
    if (reduce.matches) return;
    c.querySelectorAll('.hop i').forEach((l, i) => l.animate([{ transform: 'none' }, { transform: `translateY(-8px) rotate(${i % 2 ? 7 : -7}deg)`, offset: .35, easing: 'cubic-bezier(.5,0,.9,.5)' }, { transform: 'translateY(1.5px) scaleY(.92)', offset: .72 }, { transform: 'none' }], { duration: 460, delay: i * 26, easing: 'cubic-bezier(.2,.7,.4,1)' }));
  }
  let off = 0;
  const call = (ed, c) => { clearTimeout(off); for (const id in rides) if (id !== ed) depart(id); if (!rides[ed]?.on) hop(c); arrive(ed); };
  const wave = (ms) => { clearTimeout(off); off = setTimeout(() => { for (const id in rides) depart(id); }, ms); };
  cities.forEach((c) => {
    c.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') call(c.dataset.city, c); });
    c.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') wave(260); });
    c.addEventListener('focus', () => { if (c.matches(':focus-visible')) call(c.dataset.city, c); });
    c.addEventListener('blur', () => wave(120));
    c.addEventListener('click', () => { if (matchMedia('(hover: none)').matches) { call(c.dataset.city, c); wave(1500); } });
  });
  addEventListener('popstate', () => choose(fromUrl(), false));

  for (const li of stand.querySelectorAll('.paper')) {
    const link = li.querySelector('.paper-link');
    link.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      if (reduce.matches || document.hidden || innerWidth <= 760) return;   // a plain link, cross-faded by the browser
      e.preventDefault();
      open(li, link);
    });
  }

  // The folded paper rises straight into reading position while its lower half drops open, as one
  // movement. The reader page then starts from this exact picture, so nothing loads in twice.
  function open(li, link) {
    if (document.querySelector('.opener')) return;
    const from = li.querySelector('.fold').getBoundingClientRect(), T = coverRect(innerWidth, innerHeight);
    const page = li.querySelector('.fold .pg');
    const copy = () => { const c = page.cloneNode(true); c.removeAttribute('id'); c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id')); return c; };
    const skins = '<div class="sheet-skin relief"></div><div class="sheet-skin grain"></div>';
    const op = document.createElement('div');
    op.className = 'opener'; op.setAttribute('aria-hidden', 'true'); op.inert = true;
    op.style.cssText = `--pw:${T.pw}px;--ph:${T.ph}px;--paper:${getComputedStyle(li).getPropertyValue('--paper')}`;
    op.innerHTML = `<div class="op" style="left:${T.x}px;top:${T.y}px"><div class="op-shadow"></div><div class="op-half op-top"><div class="op-in"></div></div><div class="op-half op-low"><div class="op-in"></div><div class="op-shade"></div></div></div>`;
    document.body.append(op);
    // fit the type at full size once, exactly as the reader will, so no line breaks change at the handover
    const [a, b] = op.querySelectorAll('.op-in'), first = copy();
    first.querySelectorAll('[data-fitted]').forEach((x) => x.removeAttribute('data-fitted'));
    a.append(first); fitAll(first); b.append(first.cloneNode(true));
    for (const x of [a, b]) x.insertAdjacentHTML('beforeend', skins);
    const box = op.querySelector('.op'), low = op.querySelector('.op-low');
    li.classList.add('taken'); document.body.classList.add('opening');
    const s = from.width / T.pw, slow = window.__slow || 1;
    const t = { duration: 760 * slow, fill: 'both' };
    box.animate([{ transform: `translate(${from.left - T.x}px, ${from.top - T.y}px) scale(${s})` }, { transform: 'none' }], { ...t, duration: 640 * slow, easing: 'cubic-bezier(.45,.05,.2,1)' });
    // folded under until it clears the crease, then down and flat
    low.animate([{ transform: 'rotateX(-92deg)', offset: 0 }, { transform: 'rotateX(-92deg)', offset: .2, easing: 'cubic-bezier(.4,0,.35,1)' }, { transform: 'rotateX(5deg)', offset: .86, easing: 'ease-in-out' }, { transform: 'rotateX(0deg)', offset: 1 }], t);
    low.querySelector('.op-shade').animate([{ opacity: .3, offset: 0 }, { opacity: .3, offset: .2 }, { opacity: 0, offset: .9 }, { opacity: 0, offset: 1 }], t);
    op.querySelector('.op-shadow').animate([{ transform: 'scaleY(.5)', offset: 0 }, { transform: 'scaleY(.5)', offset: .3 }, { transform: 'scaleY(1)', offset: .88 }, { transform: 'scaleY(1)', offset: 1 }], t);
    tex.saveSkin?.();
    try { sessionStorage.setItem('corgi-times:fits', JSON.stringify({ at: new URL(link.href).pathname, list: fitsOf(first) })); } catch {}
    setTimeout(() => { keepDesk(); location.href = link.href; }, 790 * slow);
  }
  // coming back with the browser's back button restores the page mid-pick-up: put the paper down again
  addEventListener('pageshow', () => {
    document.querySelectorAll('.opener').forEach((x) => x.remove());
    document.body.classList.remove('opening');
    stand.querySelectorAll('.taken').forEach((x) => x.classList.remove('taken'));
  });

  let rz = 0;
  const size = () => { const T = coverRect(innerWidth, innerHeight); tex.skin(T.pw, T.ph, T.pw * 0.9, T.ph * 0.9, 0); moveBar(); placeStreet(); };
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { fitted.clear(); size(); fit(); }, 120); });
  choose(fromUrl(), false);
  size();
  fontsReady.then(() => { moveBar(); placeStreet(); });
}
