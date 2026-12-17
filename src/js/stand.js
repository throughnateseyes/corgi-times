// Front page: one city's papers at a time, in a two-column grid. Click one and it opens.
import { fitAll, fontsReady } from './fit.js';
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
    setTimeout(() => { location.href = link.href; }, 790 * slow);
  }
  // coming back with the browser's back button restores the page mid-pick-up: put the paper down again
  addEventListener('pageshow', () => {
    document.querySelectorAll('.opener').forEach((x) => x.remove());
    document.body.classList.remove('opening');
    stand.querySelectorAll('.taken').forEach((x) => x.classList.remove('taken'));
  });

  let rz = 0;
  const size = () => { const T = coverRect(innerWidth, innerHeight); tex.skin(T.pw, T.ph, T.pw * 0.9, T.ph * 0.9, 0); moveBar(); };
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { fitted.clear(); size(); fit(); }, 120); });
  choose(fromUrl(), false);
  size();
  fontsReady.then(moveBar);
}
