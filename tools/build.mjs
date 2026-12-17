#!/usr/bin/env node
// node tools/build.mjs  ->  dist/
// Reads every content/<edition>-<no>.json and writes a static site. No npm dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { Etch, etchSvg, footerPlate } from './etch.mjs';
import { ROOT, readConfig, loadIssues, sheetFor } from './lib.mjs';
// per-page style map (outside content/): block index -> overrides such as font, size, class
const STYLES = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'page-styles.json'), 'utf8')); } catch { return {}; } })();

const cfg = readConfig();
const DIST = path.join(ROOT, 'dist');
const SRC = path.join(ROOT, 'src');
const warnings = [];
const warn = (m) => warnings.push(m);

// ---------------------------------------------------------------- utils
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unent = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
const pct = (v) => +(v * 100).toFixed(4) + '%';
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && isFinite(v));

/** Allow only p strong em u a br ul li (plus b/i/span/ol mapped sensibly). Attributes dropped except a[href]. */
function cleanHtml(html) {
  let s = String(html ?? '');
  s = s.replace(/<\s*(script|style|iframe|object)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  s = s.replace(/<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>/g, (m, close, tag, attrs) => {
    tag = tag.toLowerCase();
    const map = { b: 'strong', i: 'em' };
    tag = map[tag] || tag;
    if (!['p', 'strong', 'em', 'u', 'a', 'br', 'ul', 'ol', 'li', 'span', 'sup', 'sub', 's'].includes(tag)) return '';
    if (close) return `</${tag}>`;
    if (tag === 'a') {
      const h = /href\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
      const href = h ? (h[2] ?? h[3]) : '';
      if (href && !/^\s*javascript:/i.test(href)) return `<a href="${esc(href)}" rel="noopener">`;
      return '<a>';
    }
    return `<${tag}>`;
  });
  return s;
}
const textOf = (html) => unent(String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li)>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
const inline = (s) => cleanHtml(s); // fields that may carry light inline html

const LOCAL = new Set();
const isLocal = (p) => typeof p === 'string' && !/^[a-z]+:|^\/|\.\./i.test(p) && fs.existsSync(path.join(ROOT, 'content', p));
function scanUrl(scan, rel = '') {
  if (!scan) return '';
  if (/^https?:\/\//.test(scan)) return scan;
  if (isLocal(scan)) { LOCAL.add(scan); return rel + 'assets/' + scan; }
  return cfg.scanBase + scan.replace(/^\//, '');
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dateLabel(issue) {
  if (issue.date && /^\d{4}-\d{2}-\d{2}$/.test(issue.date)) {
    const [y, m, d] = issue.date.split('-').map(Number);
    return issue.edition === 'sf' ? `${MONTHS[m - 1]} ${d}, ${y}` : `${d} ${MONTHS[m - 1]} ${y}`;
  }
  const a = issue.dateApprox || '';
  if (/^\d{4}-\d{2}$/.test(a)) { const [y, m] = a.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; }
  if (/^\d{4}$/.test(a)) return a;
  return 'Undated';
}
const sortKey = (i) => i.date || (i.dateApprox ? i.dateApprox + '-15' : '0000');

// ---------------------------------------------------------------- normalise
const issues = loadIssues({ onError: (f, e) => warn(`${f}: invalid JSON, skipped (${e.message})`) })
  .filter((i) => i && i.id && i.edition && Array.isArray(i.pages))
  .map(normaliseIssue)
  .sort((a, b) => (a.edition === b.edition ? b.number - a.number : (cfg.editions[a.edition]?.order ?? 9) - (cfg.editions[b.edition]?.order ?? 9)));

function normaliseIssue(issue) {
  const pages = issue.pages
    .filter((p) => p && Array.isArray(p.size))
    .sort((a, b) => a.n - b.n)
    .map((p) => ({ ...p, sheet: sheetFor(p), blocks: (p.blocks || []).map((b, i) => { const m = STYLES[issue.id]?.[p.n]; const o = m && b ? (m[i] || m['type:' + b.type]) : null; return o && b && typeof b === 'object' ? { ...b, ...o } : b; }).filter((b) => b && typeof b === 'object' && b.type) }));
  return { ...issue, number: +issue.number, pages, edName: cfg.editions[issue.edition]?.name || issue.edition };
}

// ---------------------------------------------------------------- stories
const NOSTORY = new Set(['masthead', 'rule']);
function assignStories(page) {
  let cur = null, k = 0;
  const groups = [];
  for (const b of page.blocks) {
    if (NOSTORY.has(b.type)) { b._story = null; continue; }
    const startsNew = !cur || b.type === 'ticker' || cur.solo ||
      (b.type === 'heading' && cur.blocks.some((x) => x.type !== 'heading'));
    if (startsNew) { cur = { id: `s${++k}`, blocks: [], solo: b.type === 'ticker' }; groups.push(cur); }
    cur.blocks.push(b);
    b._story = cur.id;
  }
  for (const g of groups) {
    const h = g.blocks.find((x) => x.type === 'heading' && x.font !== 'script') || g.blocks.find((x) => x.type === 'heading');
    g.title = h ? h.text : (g.blocks.find((x) => x.title)?.title || (g.blocks[0].type === 'ticker' ? 'In brief' : ''));
  }
  page._stories = groups;
  return groups;
}

// ---------------------------------------------------------------- block renderers
function posStyle(box, W, H) {
  return `left:${pct(box[0] / W)};top:${pct(box[1] / H)};width:${pct(box[2] / W)};height:${pct(box[3] / H)}`;
}
function relStyle(sub, box) {
  return `left:${pct((sub[0] - box[0]) / box[2])};top:${pct((sub[1] - box[1]) / box[3])};width:${pct(sub[2] / box[2])};height:${pct(sub[3] / box[3])}`;
}
function fontClass(f) {
  const map = { 'sans-italic': 'f-sans f-it', 'serif-bold': 'f-serif f-bold', sans: 'f-sans', serif: 'f-serif', display: 'f-display', poster: 'f-poster', script: 'f-script', spur: 'f-spur', blackletter: 'f-black', wide: 'f-wide', 'wide-text': 'f-wide f-wtext' };
  return map[f] || (f ? 'f-serif' : '');
}
const alignClass = (a) => (['left', 'center', 'right', 'justify'].includes(a) ? `al-${a}` : '');

/** crop image: an <img> of the whole scan, shifted inside an overflow box. */
function cropImg(ctx, crop, alt, extra = '', b = null) {
  const [cx, cy, cw, ch] = crop;
  const own = b && b.src ? scanUrl(b.src, ctx.rel) : '';
  const [sx, sy, sw, sh] = own ? (isBox(b.srcBox) ? b.srcBox : crop) : [0, 0, ...ctx.size];
  const st = `width:${pct(sw / cw)};height:${pct(sh / ch)};left:${pct((sx - cx) / cw)};top:${pct((sy - cy) / ch)}`;
  // clip: outline in scan pixels, for a drawing with other print close around it
  const cut = b && Array.isArray(b.clip) ? `;clip-path:polygon(${b.clip.map(([x, y]) => `${pct((x - sx) / sw)} ${pct((y - sy) / sh)}`).join(',')})` : '';
  return `<span class="crop${extra}" style="--ar:${cw}/${ch}"><img src="${esc(own || ctx.scan)}" alt="${esc(alt)}" style="${st}${cut}" loading="lazy" decoding="sync" draggable="false"></span>`;
}

function hTag(level) { return `h${Math.min(6, Math.max(2, num(level, 2) + 1))}`; }

function blockAttrs(b, ctx, cls, extraStyle = '') {
  const box = b.box;
  const x0 = box[0] / ctx.size[0], x1 = (box[0] + box[2]) / ctx.size[0];
  const story = b._story ? ` data-story="${b._story}"` : '';
  const fs = b.size ? `--fs:${b.size};` : '';
  return `class="b ${cls}${b.class ? " " + b.class : ""}" style="${posStyle(box, ...ctx.size)};${fs}${extraStyle}" data-x="${x0.toFixed(4)} ${x1.toFixed(4)}"${story}`;
}

const R = {};

R.masthead = (b, ctx) => {
  const box = b.box;
  const P = b.parts || {};
  const pick = (...c) => c.find(isBox);
  const rel = (fx, fy, fw, fh) => [box[0] + box[2] * fx, box[1] + box[3] * fy, box[2] * fw, box[3] * fh];
  const title = b.title || 'Corgi Times';
  const logoTag = (flip) => `<img class="m-logo${flip ? ' m-flip' : ''}" src="${esc(cfg.scanBase + (flip ? cfg.logoFlipped : cfg.logo))}" alt="" aria-hidden="true" draggable="false">`;
  const nameplate = (sub) => {
    const fs = sub[3] * 0.97;
    return `<div class="m-title" style="${relStyle(sub, box)};--fs:${fs.toFixed(1)}">${logoTag(false)}<span class="m-name f-black">${esc(title)}</span>${logoTag(true)}</div>`;
  };
  let inner = '';
  if (b.variant === 'cover') {
    const web = pick(P.website, b.websiteBox) || rel(0.16, 0, 0.68, 0.08);
    const rules = Array.isArray(b.rules) ? b.rules.filter(isBox) : [];
    const rt = pick(P.ruleTop, rules[0]) || rel(0, 0.2, 1, 0.012);
    const rb = pick(P.ruleBottom, rules[1]) || rel(0, 0.86, 1, 0.012);
    const el = pick(P.earLeft, b.mottoBox, b.ears?.left) || rel(0, 0.3, 0.17, 0.4);
    const er = pick(P.earRight, b.editionLabelBox, b.ears?.right) || rel(0.83, 0.3, 0.17, 0.4);
    const lg = pick(P.logo, b.titleBox) || rel(0.2, 0.28, 0.6, 0.45);
    const dl = pick(P.dateline, b.datelineBox) || rel(0.25, 0.9, 0.5, 0.08);
    const rs = b.ruleStyle || 'dotted';
    if (b.website) inner += `<p class="m-web fit f-spur" style="${relStyle(web, box)};--fs:${(web[3] * 0.92).toFixed(1)}">${esc(b.website)}</p>`;
    inner += `<span class="m-rule r-${rs}" style="${relStyle(rt, box)}"></span>`;
    if (b.motto) inner += `<p class="m-ear fit f-poster f-it" style="${relStyle(el, box)};--fs:${Math.min(el[3] * 0.25, el[2] * 0.13).toFixed(1)}"><span>${esc(b.motto)}</span></p>`;
    inner += nameplate(lg);
    if (b.editionLabel) inner += `<p class="m-ear fit f-poster" style="${relStyle(er, box)};--fs:${Math.min(er[3] * 0.25, er[2] * 0.14).toFixed(1)}"><span>${esc(b.editionLabel)}</span></p>`;
    inner += `<span class="m-rule r-${rs}" style="${relStyle(rb, box)}"></span>`;
    if (b.dateline) inner += `<p class="m-date fit f-spur" style="${relStyle(dl, box)};--fs:${(dl[3] * 0.92).toFixed(1)}">${esc(b.dateline)}</p>`;
  } else {
    const lg = pick(P.logo, b.titleBox) || box;
    inner += nameplate(lg);
    for (const r of (Array.isArray(b.rules) ? b.rules : [])) if (isBox(r)) inner += `<span class="m-rule r-solid" style="${relStyle(r, box)}"></span>`;
  }
  return `<header ${blockAttrs(b, ctx, `b-mast mast-${b.variant === 'cover' ? 'cover' : 'inside'}`)}>${inner}</header>`;
};

R.heading = (b, ctx) => {
  const t = hTag(b.level);
  const st = b.style === 'italic' ? ' f-it' : '';
  return `<${t} ${blockAttrs(b, ctx, `b-heading fit ${fontClass(b.font)}${st} ${alignClass(b.align)}${/[A-Z]{2}/.test(b.text) && !/[a-z]{2}/.test(unent(b.text)) ? ' caps' : ''}`)}><span class="hx">${esc(b.text)}</span></${t}>`;
};

R.text = (b, ctx) => {
  const cols = num(b.columns, 1);
  const extra = (cols > 1 ? `--cols:${cols};` : '') + (b.leading ? `--lh:${b.leading};` : '');
  const cls = `b-text fit ${fontClass(b.font)} ${alignClass(b.align)}${cols > 1 ? ' cols' : ''}${b.frame ? ' framed' : ''}${b.valign === 'middle' ? ' vmid' : ''}${/[a-z0-9]/i.test(textOf(b.html || '')) ? '' : ' stray'}`;
  let html = cleanHtml(b.html || '');
  if (!/^\s*<(p|ul|ol)/i.test(html)) html = `<p>${html}</p>`;
  if (/\bpills\b/.test(b.class || '')) html = html.replace(/<p>([\s\S]*?)<\/p>/g, (m, t) => '<p>' + t.split(/\s*·\s*/).map((x) => `<span class="pill">${x}</span>`).join(' ') + '</p>');
  return `<div ${blockAttrs(b, ctx, cls, extra)}><div class="tx">${html}</div></div>`;
};

R.image = (b, ctx) => {
  const crop = isBox(b.crop) ? b.crop : b.box;
  const deco = b.decorative === true;
  const cap = b.caption ? `<figcaption class="cap">${inline(b.caption)}</figcaption>` : '';
  return `<figure ${blockAttrs(b, ctx, `b-image${deco ? ' deco' : ''}`)}${deco ? ' aria-hidden="true"' : ''}>${cropImg(ctx, crop, deco ? '' : b.alt || '', '', b)}${cap}</figure>`;
};

R.comic = (b, ctx) => {
  const box = b.box;
  const panels = (b.panels || []).filter((p) => isBox(p.crop)).map((p, i) => {
    const words = [p.label ? `<span class="c-label">${esc(p.label)}</span>` : '', ...(p.dialogue || []).map((d) => `<q>${esc(d)}</q>`)].filter(Boolean).join(' ');
    return `<li class="panel" style="${relStyle(p.crop, box)}">${cropImg(ctx, p.crop, p.alt || `Panel ${i + 1}`, '', p)}${words ? `<p class="c-words">${words}</p>` : ''}</li>`;
  }).join('');
  return `<figure ${blockAttrs(b, ctx, 'b-comic')}><figcaption class="vh c-title">${esc(b.title || 'Comic strip')}</figcaption><ol class="panels">${panels}</ol></figure>`;
};

R.ticker = (b, ctx) => {
  const items = (b.items || []).map((it) => `<li><span>${inline(typeof it === 'string' ? it : it.html || it.text || '')}</span></li>`).join('');
  return `<ul ${blockAttrs(b, ctx, `b-ticker fit ${fontClass(b.font || 'serif')}`, `--fs:${b.size || Math.max(16, b.box[3] * 0.155).toFixed(1)};--n:${(b.items || []).length}`)} aria-label="News in brief">${items}</ul>`;
};

R.rule = (b, ctx) => {
  const dir = b.dir === 'v' || (b.box[3] > b.box[2] * 3) ? 'v' : 'h';
  return `<span ${blockAttrs(b, ctx, `b-rule r-${['solid', 'dotted', 'dots-end'].includes(b.style) ? b.style : 'solid'} r-${dir}`)} role="separator"></span>`;
};

function listItem(it, b, tight) {
  if (typeof it === 'string') return `<li><span class="li-label">${inline(it)}</span></li>`;
  const by = it.badge || (it.by ? `By ${it.by}` : '');
  const parts = [];
  parts.push(`<span class="li-label">${inline(it.label ?? '')}</span>`);
  // a boxed item only one or two lines tall shows its label; the value is printed elsewhere (badge art) and stays as text for readers and search
  if (it.value != null && it.value !== '') parts.push(`<span class="li-value${tight ? ' vh' : ''}">${inline(it.value)}</span>`);
  if (by) parts.push(`<span class="li-badge">${inline(by)}</span>`);
  const run = it.detail && /^[a-z]/.test(String(it.detail).trim()) && !it.value && !by;
  if (it.detail) parts.push(`${run ? ' ' : ''}<span class="li-detail${run ? ' li-run' : ''}">${inline(it.detail)}</span>`);
  return parts.join('');
}
R.list = (b, ctx) => {
  const items = Array.isArray(b.items) ? b.items : [];
  const boxed = items.length && items.every((it) => it && isBox(it.box));
  const style = b.style === 'leader' ? ' l-leader' : '';
  const hasBadge = items.some((it) => it && (it.badge || it.by));
  const titleIsHeading = b.title && ctx.page.blocks.some((x) => x.type === 'heading' && norm(x.text) === norm(b.title));
  const title = b.title ? `<h4 class="l-title${titleIsHeading ? ' vh' : ''}">${inline(b.title)}${b.count != null ? ` <span class="l-count">${esc(b.count)}</span>` : ''}</h4>` : '';
  const lis = items.map((it) => `<li${boxed ? ` class="abs" style="${relStyle(it.box, b.box)}"` : ''}>${listItem(it, b, boxed && it.box[3] < (b.size || 30) * 2.2)}</li>`).join('');
  const fs = b.size ? '' : `--fs:${guessListSize(b, items)};`;
  return `<div ${blockAttrs(b, ctx, `b-list fit ${fontClass(b.font || 'sans')} ${alignClass(b.align)}${style}${hasBadge ? ' l-menu' : ''}${boxed ? ' l-boxed' : ''}${num(b.columns, 1) > 1 ? ' cols' : ''}`, fs + (num(b.columns, 1) > 1 ? `--cols:${num(b.columns, 1)};` : ''))}>${title}<ul>${lis}</ul></div>`;
};
function guessListSize(b, items) {
  const lines = items.reduce((n, it) => n + 1 + (it && it.detail ? Math.ceil(String(it.detail).length / 38) : 0) + (it && (it.badge || it.by) ? 1 : 0), b.title ? 1.5 : 0);
  const cols = Math.max(1, num(b.columns, 1));
  return Math.max(11, Math.min(30, (b.box[3] / Math.max(1, (lines - (b.title ? 1.5 : 0)) / cols + (b.title ? 1.5 : 0))) / 1.35)).toFixed(1);
}

R.table = (b, ctx) => {
  const rows = Array.isArray(b.rows) ? b.rows : [];
  const head = Array.isArray(b.head) ? `<thead><tr>${b.head.map((h) => `<th scope="col">${inline(h)}</th>`).join('')}</tr></thead>` : '';
  const body = rows.map((r) => `<tr>${(Array.isArray(r) ? r : [r]).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
  const lines = rows.length + (head ? 1 : 0) + (b.caption ? 3 : 0);
  const fs = b.size || Math.max(11, Math.min(26, b.box[3] / Math.max(1, lines) / 1.7)).toFixed(1);
  return `<table ${blockAttrs(b, ctx, `b-table fit ${fontClass(b.font || 'sans')}`, `--fs:${fs}`)}>${b.caption ? `<caption>${inline(b.caption)}</caption>` : ''}${head}<tbody>${body}</tbody></table>`;
};

R.stats = (b, ctx) => {
  const items = (b.items || []).map((it) => `<li><strong class="st-v">${inline(it.value ?? '')}</strong><span class="st-l">${inline(it.label ?? '')}</span>${it.detail ? `<span class="st-d">${inline(it.detail)}</span>` : ''}</li>`).join('');
  const fs = b.size || Math.max(12, Math.min(26, b.box[3] / 5.2)).toFixed(1);
  return `<div ${blockAttrs(b, ctx, `b-stats fit ${fontClass(b.font || 'sans')}`, `--fs:${fs};--n:${(b.items || []).length}`)}>${b.lead ? `<p class="st-lead">${inline(b.lead)}</p>` : ''}<ul>${items}</ul></div>`;
};

R.puzzle = (b, ctx) => {
  const id = `${ctx.issue.id}-p${ctx.page.n}-b${ctx.index}`;
  const titleIsHeading = b.title && ctx.page.blocks.some((x) => x.type === 'heading' && norm(x.text) === norm(b.title));
  const title = b.title ? `<h4 class="pz-title${titleIsHeading ? ' vh' : ''}">${esc(b.title)}</h4>` : '';
  const kind = b.kind;
  const data = { kind, id };
  let body = '';
  let fsDefault = 18;
  if (kind === 'sudoku' && Array.isArray(b.grid)) {
    data.solution = Array.isArray(b.solution) ? b.solution.join('') : null;
    let rows = '';
    for (let r = 0; r < 9; r++) {
      rows += '<tr>';
      for (let c = 0; c < 9; c++) {
        const ch = (b.grid[r] || '')[c] || '.';
        const given = ch >= '1' && ch <= '9';
        rows += given ? `<td class="given">${ch}</td>` : `<td><input inputmode="numeric" maxlength="1" pattern="[1-9]" aria-label="Row ${r + 1}, column ${c + 1}" data-i="${r * 9 + c}"></td>`;
      }
      rows += '</tr>';
    }
    body = `<table class="sudoku"><caption class="vh">Sudoku grid, 9 by 9</caption><tbody>${rows}</tbody></table>`;
    fsDefault = b.box[3] / 9 * 0.62;
  } else if (kind === 'wordsearch' && Array.isArray(b.grid)) {
    const box = b.box;
    const gb = isBox(b.gridBox) ? b.gridBox : [box[0] + box[2] - Math.min(box[3], box[2] * 0.78), box[1], Math.min(box[3], box[2] * 0.78), box[3]];
    const lb = isBox(b.listBox) ? b.listBox : [box[0], box[1], Math.max(10, gb[0] - box[0] - 8), box[3]];
    data.words = (b.words || []).map(String);
    const rows = b.grid.map((row, r) => `<tr>${String(row).split('').map((ch, c) => `<td data-r="${r}" data-c="${c}">${esc(ch)}</td>`).join('')}</tr>`).join('');
    const n = Math.max(b.grid.length, 1);
    body = `<div class="ws-list" style="${relStyle(lb, box)}">${b.title ? '' : ''}<p class="ws-lt">${esc(b.title || b.listTitle || 'Words')}</p><ul>${data.words.map((w) => `<li data-w="${esc(w)}">${esc(w)}</li>`).join('')}</ul></div>` +
      `<div class="ws-grid" style="${relStyle(gb, box)};--n:${n}"><table class="ws"><caption class="vh">Word search letter grid</caption><tbody>${rows}</tbody></table></div>`;
    fsDefault = Math.min(gb[3] / n * 0.55, lb[3] / Math.max(8, data.words.length + 2) / 1.6);
    return `<section ${blockAttrs(b, ctx, `b-puzzle pz-wordsearch`, `--fs:${(b.size || fsDefault).toFixed ? (b.size || fsDefault).toFixed(1) : b.size}`)} data-pz='${esc(JSON.stringify(data))}' aria-label="Word search">${body}</section>`;
  } else if (kind === 'cryptogram') {
    const cipher = String(b.cipher || '');
    data.solution = b.solution ? String(b.solution) : null;
    data.cipher = cipher;
    const clues = typeof b.clues === 'string' ? b.clues : (b.clues && typeof b.clues === 'object' ? 'Hint: ' + Object.entries(b.clues).map(([k, v]) => `${k} = ${v}`).join(', ') : '');
    const words = cipher.split(/(\s+)/).map((w) => {
      if (/^\s+$/.test(w)) return ' ';
      return `<span class="cg-w">${w.split('').map((ch) => /[A-Za-z]/.test(ch) ? `<span class="cg-c"><input maxlength="1" data-c="${ch.toUpperCase()}" aria-label="Letter for ${ch.toUpperCase()}"><b aria-hidden="true">${esc(ch)}</b></span>` : `<span class="cg-p">${esc(ch)}</span>`).join('')}</span>`;
    }).join('');
    body = `${b.intro ? `<p class="pz-intro">${inline(b.intro)}</p>` : ''}<p class="cg-cipher" aria-label="Cipher: ${esc(cipher)}">${words}</p>${clues ? `<p class="cg-clues">${inline(clues)}</p>` : ''}${b.difficulty ? `<p class="cg-diff">Difficulty: ${inline(b.difficulty)}</p>` : ''}${b.outro ? `<p class="cg-diff">${inline(b.outro)}</p>` : ''}`;
    fsDefault = 19;
  } else if (kind === 'scramble' || kind === 'ladder') {
    const items = (b.items || []).map((it, i) => {
      const blank = !it.given && (!it.prompt || /^[_\s-]*$/.test(it.prompt) || (kind === 'ladder' && it.answer && it.prompt !== it.answer));
      const isGiven = kind === 'ladder' && !blank;
      const ans = it.answer ? String(it.answer) : '';
      if (kind === 'scramble') {
        return `<li>${it.hint ? `<span class="sc-hint">${inline(it.hint)}</span>` : ''}<span class="sc-word">${esc(it.prompt || '')}</span> <input class="pz-in" data-k="${i}" data-a="${esc(ans)}" aria-label="Unscramble ${esc(it.prompt || '')}" autocomplete="off" spellcheck="false"></li>`;
      }
      return `<li>${isGiven ? `<span class="ld-word">${esc(it.prompt)}</span>` : `<input class="pz-in" data-k="${i}" data-a="${esc(ans)}" maxlength="${ans.length || 6}" aria-label="Step ${i + 1}${it.hint ? ': ' + esc(unent(it.hint)) : ''}" autocomplete="off" spellcheck="false">`}${it.hint ? `<span class="ld-hint">${inline(it.hint)}</span>` : ''}</li>`;
    }).join('');
    body = `${b.intro ? `<p class="pz-intro">${inline(b.intro)}</p>` : ''}<ol class="${kind === 'ladder' ? 'ld' : 'sc'}">${items}</ol>`;
    fsDefault = 16;
  } else if (kind === 'maze') {
    const crop = isBox(b.crop) ? b.crop : b.box;
    body = `${cropImg(ctx, crop, b.alt || 'Maze', '', b)}<canvas class="mz-ink" aria-hidden="true"></canvas>`;
  } else {
    body = `<p>${esc(b.intro || '')}</p>`;
  }
  const fs = b.size || +fsDefault.toFixed(1);
  const label = { sudoku: 'Sudoku', cryptogram: 'Cryptogram', scramble: 'Word scramble', ladder: 'Word ladder', maze: 'Maze' }[kind] || 'Puzzle';
  return `<section ${blockAttrs(b, ctx, `b-puzzle pz-${esc(kind)}${kind === 'maze' ? '' : ' fit'} ${fontClass(b.font || 'serif')}`, `--fs:${fs}`)} data-pz='${esc(JSON.stringify(data))}' aria-label="${label}">${title}${body}</section>`;
};
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function renderBlock(b, ctx) {
  if (!isBox(b.box)) { warn(`${ctx.issue.id} p${ctx.page.n}: ${b.type} block without a valid box skipped`); return ''; }
  const fn = R[b.type];
  if (!fn) { warn(`${ctx.issue.id} p${ctx.page.n}: unknown block type "${b.type}" skipped`); return ''; }
  try { return fn(b, ctx); } catch (e) { warn(`${ctx.issue.id} p${ctx.page.n}: ${b.type} failed (${e.message})`); return ''; }
}

function renderPage(issue, page, { lazy = true, idPrefix = 'p', rel = '' } = {}) {
  const [W, H] = page.size;
  const ctx = { issue, page, size: [W, H], rel, scan: scanUrl(page.scan, rel) };
  assignStories(page);
  // the first words of each story are marked, so the text view can open stories the same way every time
  const opened = new Set();
  const blocks = page.blocks.map((b, index) => {
    let html = renderBlock(b, { ...ctx, index });
    if (b.type === 'heading' && num(b.level, 2) > 1) {          // a title over photos only has nothing to say in the text view
      const rest = page.blocks.slice(index + 1), end = rest.findIndex((x) => x.type === 'heading');
      const under = (end < 0 ? rest : rest.slice(0, end)).filter((x) => x.type !== 'rule');
      if (under.length && under.every((x) => x.type === 'image')) html = html.replace('class="b ', 'class="b bare ');
    }
    const id = /data-story="([^"]+)"/.exec(html.slice(0, 600))?.[1];
    if (!id || opened.has(id) || ['image', 'rule', 'masthead'].includes(b.type) || !/[a-z0-9]/i.test(blockText(b))) return html;
    opened.add(id);
    return html.replace('class="b ', 'class="b st-open ');
  }).join('\n');
  const total = issue.pages.length;
  const label = `Page ${page.n} of ${total}${page.name ? ': ' + page.name : ''}`;
  const rail = `<p class="pg-rail" aria-hidden="true"><b>${page.n}</b><span>${esc(page.name || '')}</span></p>`;
  let html = `<section class="pg sheet-${page.sheet}" id="${idPrefix}${page.n}" data-n="${page.n}" data-sheet="${page.sheet}" data-size="${W} ${H}" aria-label="${esc(label)}">` + rail +
    `<div class="pg-in" style="--W:${W};--H:${H};--ar:${W}/${H}">${blocks}</div></section>`;
  if (!lazy) html = html.replace(/ loading="lazy"/g, '');
  return html;
}

// ---------------------------------------------------------------- page shell
function fontLink() {
  const fams = [...new Set(Object.values(cfg.fonts).map((f) => f.google).filter(Boolean))];
  return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
    `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${fams.map((f) => 'family=' + f).join('&')}&display=swap">`;
}
function fontVars() {
  const f = (k) => `'${cfg.fonts[k]?.family || ''}'`;
  return `:root{--f-black:${f('blackletter')},serif;--f-display:${f('display')},serif;--f-poster:${f('poster')},'Arial Narrow',sans-serif;--f-script:${f('script')},cursive;--f-sans:${f('sans')},system-ui,sans-serif;--f-serif:${f('serif')},Georgia,serif;--f-spur:${f('spur')},sans-serif;--f-wide:${f('wide')},'Arial Black',sans-serif;--f-ui:${f('ui')},system-ui,-apple-system,'Segoe UI',sans-serif}`;
}
function shell({ title, description, canonical, rel, bodyClass, bodyStyle = '', head = '', body, scripts = [], foot, card }) {
  card ||= { src: 'assets/thumb.png', alt: 'Two corgis either side of the Corgi Times nameplate' };
  return `<!doctype html>
<html lang="${cfg.lang || 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${cfg.indexable ? '' : '<meta name="robots" content="noindex">\n'}<link rel="canonical" href="${esc(canonical)}">
<meta name="theme-color" content="#e6e5df">
<link rel="icon" href="${rel}assets/icon.svg" type="image/svg+xml">
<link rel="icon" href="${rel}assets/icon-64.png" sizes="64x64" type="image/png">
<link rel="apple-touch-icon" href="${rel}assets/icon-180.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(cfg.siteTitle)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(abs(card.src))}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(card.alt)}">
<meta name="twitter:card" content="summary_large_image">
${fontLink()}
<style>${fontVars()}</style>
<link rel="stylesheet" href="${rel}assets/site.css">
<script>document.documentElement.classList.add('js')</script>
${scripts.map((s) => `<script type="module" blocking="render" src="${rel}assets/${s}"></script>`).join('\n')}
${head}
</head>
<body class="${bodyClass}" style="${bodyStyle}">
${body}
${foot || ''}
</body>
</html>
`;
}
// the masthead corgi, redrawn as a shape so it stays sharp at any size (faces left)
const CORGI = fs.readFileSync(path.join(SRC, 'art', 'corgi.txt'), 'utf8').trim();
const CORGI_WHITE = 'M27 53 48 42 70 50 69 78 112 108 106 126H45L49 113C37 101 31 84 39 68L36 65Z';
const mark = (cls) => `<svg class="${cls}" viewBox="22 20 106 110" aria-hidden="true"><path d="${CORGI_WHITE}" fill="var(--paper,#fafaf5)"/><path fill-rule="evenodd" d="${CORGI}"/></svg>`;
const iconSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="26" fill="#fafaf5"/><g transform="translate(64 64) scale(-1.02 1.02) translate(-75 -75)"><path fill-rule="evenodd" fill="#161616" d="${CORGI}"/></g></svg>`;
const sentence = (t) => { t = unent(t); return /[a-z]{2}/.test(t) ? t : t.replace(/[A-Z][A-Z']+/g, (w) => (/^(YC|AI|GTM|SF|NYC|LA|CEO|COO|UK|XMAS)$/.test(w) ? (w === 'XMAS' ? 'Xmas' : w) : w[0] + w.slice(1).toLowerCase())); };
const abs = (p) => new URL(p, cfg.baseUrl).href;
const issueUrl = (i) => `${i.edition}/${i.number}/`;
// the rides: ink line drawings with the corgi aboard, driving right along the rule under the cities
const rider = (x, y, h, cls = '') => `<g class="rider ${cls}"><g transform="translate(${x + h * .964} ${y}) scale(${-h / 110} ${h / 110}) translate(-22 -20)"><path d="${CORGI_WHITE}" fill="#fafaf5"/><path fill-rule="evenodd" d="${CORGI}" fill="#161616"/></g></g>`;
const wheel = (x, y, r) => `<g class="wheel" style="transform-origin:${x}px ${y}px"><circle cx="${x}" cy="${y}" r="${r}" fill="#161616"/><circle cx="${x}" cy="${y}" r="${r * .42}" fill="#fafaf5"/><path d="M${x - r * .8} ${y}H${x + r * .8}M${x} ${y - r * .8}V${y + r * .8}" stroke="#fafaf5" stroke-width="1"/></g>`;
const RIDES = {
  sf: `<svg viewBox="0 0 150 72" width="150" height="72" fill="none" stroke="#161616" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M28 63h88" stroke-width="5"/>${[40, 58, 92, 110].map((x) => wheel(x, 66, 5)).join('')}
<path d="M10 56.5h130" stroke-width="3.4"/><path d="M6 60h10M134 60h10" stroke-width="2"/>
<path d="M22 39h62v16H22z" style="fill:var(--ride,#ff5c00)"/><path d="M26 42.5h54v9H26z" style="stroke:var(--ride-line,#fafaf5)" stroke-width="1"/>
<path d="M22 19h62v20H22z" fill="#fafaf5"/><path d="M34.4 19v20M46.8 19v20M59.2 19v20M71.6 19v20"/>
<path d="M25 36 32 22M50 36l6-12" stroke-width=".8"/>
${rider(93, 24.5, 30.5)}
<path d="M14 19v37M88 19v37M112 19v25M136 19v37" stroke-width="1.8"/><path d="M112 44h24" stroke-width="1.8"/>
<path d="M4 19.4C6 15 14 13.4 22 13.4h106c8 0 16 1.6 18 6z" fill="#161616"/>
<path d="M26 13C28 7.6 32 6 38 6h74c6 0 10 1.6 12 7z" fill="#fafaf5"/><path d="M42 9.5h8M56 9.5h8M70 9.5h8M84 9.5h8M98 9.5h8" stroke-width="2.4"/>
<g class="bell"><path d="M117 5.6a3.6 3.6 0 0 1 7.2 0z" fill="#ff5c00" transform="translate(-.6 .8)"/></g>
<circle cx="140.5" cy="49" r="3.2" fill="#fafaf5"/></svg>`,
  london: `<svg viewBox="0 0 150 72" width="150" height="72" fill="none" stroke="#161616" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
${rider(30, 1.5, 27, 'r2')}${rider(74, 0, 29)}
<path d="M8 25.5h134c1.6 0 2.4 1 2.4 2.4V59c0 1.6-1 2.6-2.6 2.6H10c-1.6 0-2.6-1-2.6-2.6V27c0-1 .2-1.5.6-1.5z" style="fill:var(--ride,#ff5c00)"/>
<path d="M8 33h136" style="stroke:var(--ride-line,#fafaf5)" stroke-width="2.4"/>
<path d="M26 38h16v11H26zM46 38h16v11H46zM66 38h16v11H66zM86 38h16v11H86zM106 38h16v11h-16z" fill="#fafaf5"/>
<path d="M127 38h17.4v13H127z" fill="#fafaf5"/><path d="M12 38h9v23.5h-9z" fill="#161616"/>
<path d="M29 46l4-6M49 46l4-6M69 46l4-6M89 46l4-6M109 46l4-6M131 48l6-8" stroke-width=".8"/>
<path d="M8 25.5V19h14" stroke-width="1.8"/><path d="M120 25.5 126 14h3l13 11.5" fill="#fafaf5"/>
<path d="M24 61.6a9.5 9.5 0 0 1 19 0zM107 61.6a9.5 9.5 0 0 1 19 0z" fill="#161616"/>${wheel(33.5, 63, 7.6)}${wheel(116.5, 63, 7.6)}
<circle cx="142" cy="56" r="2.4" fill="#fafaf5"/></svg>`,
};
const paperStyle = (ed) => `--paper:${cfg.editions[ed]?.paper || '#fafaf5'}`;

// ---------------------------------------------------------------- reader pages
function stories(issue) {
  const out = [];
  for (const p of issue.pages) {
    for (const g of p._stories || []) {
      const text = g.blocks.map((b) => blockText(b)).filter(Boolean).join('\n\n');
      if (!text.trim()) continue;
      out.push({ page: p.n, story: g.id ?? g.story ?? '', title: g.title || p.name, text });
    }
  }
  return out;
}
function blockText(b) {
  switch (b.type) {
    case 'heading': return unent(b.text || '');
    case 'text': return textOf(b.html);
    case 'image': return b.decorative ? '' : (b.caption ? textOf(b.caption) : '');
    case 'comic': return [b.title, ...(b.panels || []).flatMap((p) => [p.label, ...(p.dialogue || [])])].filter(Boolean).map(unent).join('\n');
    case 'ticker': return (b.items || []).map((i) => '- ' + textOf(typeof i === 'string' ? i : i.html || '')).join('\n');
    case 'list': return [b.title ? textOf(b.title) : '', ...(b.items || []).map((it) => typeof it === 'string' ? '- ' + textOf(it) : '- ' + [it.label, it.value, it.badge || (it.by ? 'By ' + it.by : ''), it.detail].filter(Boolean).map(textOf).join(', '))].filter(Boolean).join('\n');
    case 'table': return [b.caption ? textOf(b.caption) : '', (b.head || []).map(textOf).join(' | '), ...(b.rows || []).map((r) => (Array.isArray(r) ? r : [r]).map(textOf).join(' | '))].filter(Boolean).join('\n');
    case 'stats': return [b.lead ? textOf(b.lead) : '', ...(b.items || []).map((i) => `- ${textOf(i.value)} ${textOf(i.label)}${i.detail ? ': ' + textOf(i.detail) : ''}`)].filter(Boolean).join('\n');
    case 'puzzle': return [b.title, b.intro, b.cipher, typeof b.clues === 'string' ? b.clues : ''].filter(Boolean).map((s) => textOf(s)).join('\n');
    default: return '';
  }
}

function issueTitle(i) { return `${cfg.siteTitle}, ${i.edName} No. ${i.number}: ${i.title || ''}`.replace(/: $/, ''); }

function jsonLd(issue, arts) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'PublicationIssue',
    '@id': abs(issueUrl(issue)),
    url: abs(issueUrl(issue)),
    name: `${issue.title || 'Issue ' + issue.number}`,
    issueNumber: String(issue.number),
    isPartOf: { '@type': 'Periodical', name: `${cfg.siteTitle} (${issue.edName})`, url: abs('') },
    numberOfPages: issue.pages.length,
    hasPart: arts.filter((a) => a.title).map((a) => ({ '@type': 'Article', headline: a.title.slice(0, 110), pageStart: a.page, articleBody: a.text.slice(0, 4000), url: abs(issueUrl(issue)) + '#p' + a.page })),
  };
  if (issue.date) data.datePublished = issue.date; // no invented day for approximate dates
  if (issue.address) data.locationCreated = { '@type': 'Place', address: issue.address };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

// Line icons for the reader, drawn on one 20 unit grid. Both states ship; CSS shows the right one.
const icon = (cls, d) => `<svg class="${cls}" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" aria-hidden="true"><path d="${d}"/></svg>`;
const LENS = 'M13.2 13.2L17.5 17.5M14.5 8.5a6 6 0 1 1-12 0a6 6 0 0 1 12 0zM6 8.5h5', HORN = 'M2.5 7.5v5H5.5L10 16.5v-13L5.5 7.5z';
const ICONS = { in: icon('i-off', LENS + 'M8.5 6v5'), out: icon('i-on', LENS), quiet: icon('i-off', HORN + 'M13.5 8l4 4M17.5 8l-4 4'), loud: icon('i-on', HORN + 'M13 7.5a3.6 3.6 0 0 1 0 5M15.4 5a7.2 7.2 0 0 1 0 10') };

/** A small folded copy of another paper, kept inert until its link is pointed at. */
const peek = (i, rel) => i ? `<template data-peek="${i.id}"><span class="peek-fold" style="${paperStyle(i.edition)}">${renderPage(i, i.pages[0], { idPrefix: `pk-${i.id}-`, rel }).replace(/loading="lazy"/g, 'loading="eager"')}</span><span class="peek-t"><b>No. ${i.number}</b> ${esc(i.title || '')}</span><span class="peek-d">${esc(dateLabel(i))}</span></template>` : '';

// ---------------------------------------------------------------- link previews
/** The picture shown when a paper's link is shared. tools/cards.mjs takes it from the page below. */
const cardFile = (issue) => path.join(ROOT, 'content', 'cards', issue.id + '.jpg');
const cardOf = (issue) => fs.existsSync(cardFile(issue)) ? { src: `assets/cards/${issue.id}.jpg`, alt: `Front page of ${issueTitle(issue)}, ${dateLabel(issue)}` } : undefined;
const cardPage = (issue) => `<!doctype html><meta charset="utf-8"><title>${esc(issue.id)}</title>${fontLink()}<style>${fontVars()}</style><link rel="stylesheet" href="../assets/site.css">
<style>html, body { margin: 0; height: 100%; overflow: hidden; background: #ff5c00; }
.card { position: absolute; left: 130px; top: 46px; width: 940px; }
.card .fold { aspect-ratio: .7071; }</style>
<body class="card-page"><div class="card paper" style="${paperStyle(issue.edition)}"><span class="sheet"><span class="fold">${renderPage(issue, issue.pages[0], { rel: '../' }).replace(/loading="lazy"/g, 'loading="eager"')}</span></span></div>
<script type="module">import { fitAll, fontsReady } from '../assets/fit.js';
const imgs = [...document.images]; await Promise.all(imgs.map((i) => i.decode().catch(() => {}))); await fontsReady; fitAll(document.querySelector('.pg'));
const bad = imgs.filter((i) => !i.naturalWidth).length;
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.card = bad ? bad + ' pictures did not load' : 'ready'; }));</script>`;

function readerPage(issue, sib) {
  const rel = '../../';
  const pagesHtml = issue.pages.map((p) => renderPage(issue, p, { rel })).join('\n');
  const arts = stories(issue);
  const desc = `${issue.edName} No. ${issue.number}, ${dateLabel(issue)}. ${arts.filter((a) => a.title).slice(0, 4).map((a) => a.title).join('; ')}.`.slice(0, 300);
  const ed = cfg.editions[issue.edition] || {};
  const nav = (i, relName, label) => i ? `<a class="fo-link fo-${relName}" href="${rel}${issueUrl(i)}" rel="${relName}" data-issue="${i.id}"><span class="fo-dir">${label} paper: </span>No. ${i.number}</a>` : '';
  // contents: one line per page, the lead story standing in for "Front page"
  const toc = issue.pages.map((p) => { const own = arts.filter((a) => a.page === p.n && a.title); return { page: p.n, story: p.n === 1 ? own[0]?.story || '' : '', title: p.n === 1 ? own[0]?.title || p.name : p.name || own[0]?.title || `Page ${p.n}` }; });
  const contents = toc.length < 2 ? '' : `<nav class="toc" aria-label="In this issue"><h2>In this issue</h2><ol>${toc.map((a) => `<li><a href="#p${a.page}" data-page="${a.page}" data-to="${a.story}"><span class="toc-t">${esc(sentence(a.title))}</span><span class="toc-p">${a.page}</span></a></li>`).join('')}</ol></nav>`;
  const onward = [sib.newer, sib.older].filter(Boolean).map((i) => `<a href="${rel}${issueUrl(i)}"><span>${i === sib.newer ? 'Newer' : 'Older'} paper</span><b>No. ${i.number}</b> ${esc(i.title || '')}</a>`).join('');
  const notes = (issue.notes || []).length ? `<details class="notes"><summary>Transcription notes</summary><ul>${issue.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : '';
  const body = `
<a class="skip" href="#issue">Skip to the paper</a>
<header class="folio-bar">
  <a class="fo-home" href="${rel}index.html?city=${issue.edition}">${mark('fo-mark')}<span class="fo-sub">All issues</span></a>
  <div class="fo-tools">
    <div class="fo-views" role="group" aria-label="View"><button type="button" class="fo-btn" data-view="read" aria-pressed="false">Read</button><button type="button" class="fo-btn" data-view="pages" aria-pressed="true">Pages</button><button type="button" class="fo-btn" data-view="text" aria-pressed="false">Text only</button></div>
    <div class="fo-icons">
      <button type="button" class="fo-btn fo-icon fo-zoom" aria-label="Zoom in" data-tip="Zoom in">${ICONS.in}${ICONS.out}</button>
      <button type="button" class="fo-btn fo-icon fo-sound" aria-label="Paper sound" aria-pressed="false" data-tip="Turn sound on">${ICONS.quiet}${ICONS.loud}</button>
    </div>
  </div>
  <nav class="folio" aria-label="Issues">
    <p class="fo-line"><b>No. ${issue.number}</b> <span class="fo-ed">${esc(issue.edName)}</span> <span class="fo-page">${issue.pages.length} pages</span></p>
    <p class="fo-sibs">${nav(sib.newer, 'prev', 'Newer')}${nav(sib.older, 'next', 'Older')}</p>
    ${peek(sib.newer, rel)}${peek(sib.older, rel)}
  </nav>
</header>
<main id="issue" class="issue-wrap" tabindex="-1">
  <h1 class="vh">${esc(issueTitle(issue))}</h1>
  <p class="issue-meta">${esc(issue.edName)} edition, No. ${issue.number}, ${esc(dateLabel(issue))}.</p>
  <article class="issue" data-issue="${esc(issue.id)}" data-edition="${esc(issue.edition)}" data-number="${issue.number}" data-edname="${esc(issue.edName)}" data-pages="${issue.pages.length}">
${contents}
${pagesHtml}
  </article>
  ${onward ? `<nav class="onward" aria-label="More papers">${onward}</nav>` : ''}
  ${notes}
  <p class="md-link"><a href="issue.md">Plain text version</a></p>
</main>`;
  return shell({
    title: `${issueTitle(issue)} (${dateLabel(issue)})`,
    description: desc,
    canonical: abs(issueUrl(issue)),
    rel,
    bodyClass: `reader ed-${issue.edition}`,
    bodyStyle: paperStyle(issue.edition),
    head: jsonLd(issue, arts),
    body,
    scripts: ['desk.js', 'reader.js'],
    card: cardOf(issue),
  });
}

// ---------------------------------------------------------------- markdown
function issueMd(issue) {
  const out = [`# ${issueTitle(issue)}`, '', `${issue.edName} edition, ${dateLabel(issue)}.${issue.motto ? ' Motto: ' + issue.motto + '.' : ''}${issue.address ? ' ' + issue.address + '.' : ''}`, '', `> ${cfg.footer}`, ''];
  for (const p of issue.pages) {
    out.push(`## Page ${p.n}${p.name ? ': ' + p.name : ''}`, '');
    for (const b of p.blocks) {
      if (b.type === 'heading') { out.push(`${'#'.repeat(Math.min(6, num(b.level, 2) + 2))} ${unent(b.text || '')}`, ''); continue; }
      if (b.type === 'image' && !b.decorative && b.alt) { out.push(`*[Image: ${b.alt}]*${b.caption ? ' ' + textOf(b.caption) : ''}`, ''); continue; }
      if (b.type === 'masthead') { out.push([b.website, b.motto, b.editionLabel, b.dateline].filter(Boolean).join(' | '), ''); continue; }
      const t = blockText(b);
      if (t) out.push(t, '');
    }
  }
  if ((issue.notes || []).length) out.push('## Transcription notes', '', ...issue.notes.map((n) => `- ${n}`), '');
  return out.join('\n');
}

// ---------------------------------------------------------------- newsstand
function standPage(byEd) {
  const rel = '';
  const order = Object.keys(cfg.editions).sort((a, b) => cfg.editions[a].order - cfg.editions[b].order);
  const piles = order.map((ed) => {
    const list = byEd[ed] || [];   // newest first
    const E = cfg.editions[ed];
    const papers = list.map((iss, k) => {
      const cover = iss.pages[0];
      const page = renderPage(iss, cover, { idPrefix: `st-${iss.id}-` });
      return `<li class="paper" data-issue="${iss.id}" data-ed="${ed}" style="${paperStyle(ed)}">
  <a class="paper-link" href="${issueUrl(iss)}" data-issue="${iss.id}" aria-label="${esc(`${E.name} No. ${iss.number}, ${iss.title || ''}, ${dateLabel(iss)}`)}">
    <span class="sheet"><span class="fold" aria-hidden="true">${k < 4 ? page.replace(/loading="lazy"/g, 'loading="eager"') : page}</span></span>
    <span class="tag"><span class="tag-no">No. ${iss.number}</span><span class="tag-title">${esc(iss.title || '')}</span><span class="tag-date">${esc(dateLabel(iss))}</span></span>
  </a>
</li>`;
    }).join('\n');
    return `<section class="drift" data-ed="${ed}" aria-labelledby="h-${ed}">
  <h2 class="drift-h" id="h-${ed}">${esc(E.name)}</h2>
  <ul class="pile">${papers}</ul>
</section>`;
  }).join('\n');
  const choices = order.map((ed) => {
    const n = (byEd[ed] || []).length;
    const name = cfg.editions[ed].name;
    return `<a class="city" href="?city=${ed}" data-city="${ed}"><span class="vh">${esc(name)}</span><span class="hop" aria-hidden="true">${[...name].map((c, i) => (c === ' ' ? ' ' : `<i style="--i:${i}">${esc(c)}</i>`)).join('')}</span> <span class="n">${n}<span class="vh"> ${n === 1 ? 'issue' : 'issues'}</span></span></a>`;
  }).join('');
  const body = `
<a class="skip" href="#stand">Skip to the papers</a>
<header class="stand-head">
  <h1 class="nameplate"><img src="${cfg.scanBase}${cfg.logoFlipped}" alt="">Corgi Times<img src="${cfg.scanBase}${cfg.logo}" alt=""></h1>
  <p class="np-tag">${esc(cfg.tagline)}</p>
</header>
<div class="cities-bar"><nav class="cities" aria-label="City">${choices}<span class="city-bar" aria-hidden="true"></span><span class="street" aria-hidden="true">${order.map((ed) => RIDES[ed] ? `<span class="ride" data-ride="${ed}">${RIDES[ed]}</span>` : '').join('')}</span></nav></div>
<main id="stand" class="stand" tabindex="-1">
${piles}
</main>`;
  const foot = footer(order);
  return shell({
    title: `${cfg.siteTitle}: newsstand`,
    description: `Every issue of ${cfg.siteTitle}, San Francisco and London, recreated as live type you can read, search and turn. ${cfg.footer}`,
    canonical: abs(''),
    rel,
    bodyClass: 'standpage',
    body,
    head: `<script type="speculationrules">{"prefetch":[{"source":"document","where":{"selector_matches":".paper-link"},"eagerness":"moderate"}]}</script>\n<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Periodical', name: cfg.siteTitle, url: abs(''), hasPart: issues.map((i) => ({ '@type': 'PublicationIssue', issueNumber: String(i.number), name: i.title, url: abs(issueUrl(i)), ...(i.date ? { datePublished: i.date } : {}) })) }).replace(/</g, '\\u003c')}</script>`,
    scripts: ['desk.js', 'stand.js', 'foot.js'],
    foot,
  });
}

// Shading on the rides: under the roofs, and along the skirts.
const RIDE_SHADE = {
  sf: (e) => { e.hatch([[23, 20], [83, 20], [83, 24], [23, 24]], () => .6, 1.15, 1.9, .2, .62, .1); for (let x = 28; x < 80; x += 2.6) if (e.r() > .3) e.pull(x, 52.6 - e.rr(0, 1), x + 1.5, 47 + e.rr(0, 2), .55, .05); for (let x = 12; x < 138; x += 6) e.pull(x, 17.4, x + 3.6, 17.2, .1, 0); },
  london: (e) => { e.hatch([[45, 52.5], [105, 52.5], [105, 60.5], [45, 60.5]], (x, y) => .1 + (y - 52) * .07, 0, 2.1, .16, .75, .12); e.hatch([[23, 35.2], [143, 35.2], [143, 37.2], [23, 37.2]], () => .6, 1.1, 2.3, .2, .55, .05); e.hatch([[128, 52.5], [141, 52.5], [141, 60], [128, 60]], () => .6, 1, 2.2, .2, .6, .05); },
};
/** The paper in the courier's mouth. */
function paperCut() {
  const e = new Etch(7, 20), ol = (p, w) => e.outline(p, w, true, .5);
  e.block([[-19, -11.5], [17.5, -11.5], [19.5, -9], [19.5, 12], [-19, 12]], '#fafaf5', .1);
  ol([[-19, -11.5], [17.5, -11.5], [19.5, -9], [19.5, 12], [-19, 12]], 1.5); e.pull(17.4, -11, 17.4, 11.5, 1.1, .2);
  e.pull(-15.5, -7, 14, -7, 3.5, .25, { lift: .75, tin: .04, tout: .05 });
  for (const y of [-.8, 2.2, 5.2, 8.2]) e.pull(1.2, y, 13.6 - e.rr(0, 2.5), y, 1, .12, { lift: .6 });
  ol([[-15, -2], [-2.5, -2], [-2.5, 8.6], [-15, 8.6]], .9); e.hatch([[-14.5, 2.5], [-9, -.5], [-3, 4], [-3, 8.2], [-14.5, 8.2]], () => .6, .9, 1.7, .2, .7, .05);
  return e.svg();
}

// The footer: one flat colour, one drawing. The paper road runs from the Golden Gate to the clock tower;
// the rides from the city tabs and the masthead corgi are out delivering on it.
const PLATE = footerPlate();
function footer(order) {
  const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const ride = (ed, x, s, d) => `<g transform="translate(${x} ${(356 - 72 * s).toFixed(1)}) scale(${s})"><g class="ft-bob" style="--d:${d}s" fill="none" stroke="#161616" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${ed === 'sf' ? '<path d="M16 16h120v42H16z" fill="var(--bg)" stroke="none"/>' : ''}${etchSvg(inner(RIDES[ed]), ed === 'sf' ? 11 : 23, RIDE_SHADE[ed])}</g></g>`;
  const H = 196, s = H / 110;
  const courier = `<g transform="translate(${760 + 53 * s} ${(355 - 108.2 * s).toFixed(1)}) scale(${-s} ${s}) translate(-22 -20)"><g class="ft-trot"><path d="${CORGI_WHITE}" fill="#fafaf5"/><path fill-rule="evenodd" d="${CORGI}" fill="#161616"/><g transform="translate(22 63) rotate(9)" stroke="none">${paperCut()}</g></g></g>`;
  const credit = cfg.credit ? `<p class="ft-by">${esc(cfg.credit.text)} <a href="${esc(cfg.credit.url)}">${esc(cfg.credit.name)}</a><span class="ft-win" aria-hidden="true"><canvas width="187" height="123" data-src="assets/nate-window.webp" data-n="125" data-cols="10" data-loop="36" data-ms="90"></canvas></span></p>` : '';
  const image = (f, x, w, cls = '') => `<image${cls} href="assets/${f}.svg" x="${x}" width="${w}" height="500"/>`;
  return `<footer class="foot">
  <div class="ft-wrap ft-top">
    <div><a class="ft-name" href="index.html" aria-label="Corgi Times, front page">Corgi Times</a><p>${esc(cfg.tagline)}</p>${credit}</div>
    <nav aria-label="Papers"><h2>Papers</h2><ul>${order.map((ed) => `<li><a href="?city=${ed}">${esc(cfg.editions[ed].name)}</a></li>`).join('')}</ul></nav>
    <nav aria-label="Corgi"><h2>Corgi</h2><ul><li><a href="https://www.corgi.insure/">corgi.insure</a></li><li><a href="https://www.corgi.insure/careers">Careers</a></li><li><a href="https://corgitimes.substack.com">Substack</a></li></ul></nav>
    <div class="ft-copy"><h2>Pick up a physical copy</h2><address><b>San Francisco</b><br>9 Claude Lane</address><address><b>London</b><br>74 Great Eastern Street, Shoreditch, EC2A&nbsp;3JL</address></div>
  </div>
  <div class="ft-art"><svg viewBox="0 50 1440 436" role="img" aria-label="A corgi carries the paper along a road of newsprint, between a San Francisco cable car and a London bus full of corgis">${PLATE.clouds.map((c, i) => `<g class="ft-cloud c${i + 1}">${c}</g>`).join('')}${image('footer', 0, 1440)}${[1, 2].map((i) => image(`footer-water-${i}`, -20, 1480, ` class="ft-wave w${i}"`)).join('')}<g clip-path="url(#ft-rib)"><clipPath id="ft-rib"><path d="M0 352h1440v32H0z"/></clipPath><text x="0" y="372" class="ft-road">${'CORGI TIMES \u2022 SAN FRANCISCO \u2022 LONDON \u2022 '.repeat(5)}<animate attributeName="x" from="0" to="-430.4" dur="9s" repeatCount="indefinite"/></text></g>${ride('sf', 318, 1.75, -.2)}${ride('london', 892, 1.7, -.45)}${courier}</svg></div>
</footer>`;
}

// ---------------------------------------------------------------- compare (dev only)
function comparePage() {
  const list = issues.map((i) => ({ id: i.id, url: issueUrl(i), pages: i.pages.map((p) => ({ n: p.n, name: p.name, scan: scanUrl(p.scan), size: p.size })) }));
  const body = `
<header class="cmp-head">
  <h1>Compare <span>dev only</span></h1>
  <label>Issue <select id="c-issue">${list.map((i) => `<option value="${i.id}">${i.id}</option>`).join('')}</select></label>
  <label>Page <select id="c-page"></select></label>
  <label>Mode <select id="c-mode"><option value="side">Side by side</option><option value="overlay">Overlay slider</option><option value="diff">Difference</option></select></label>
  <label class="c-slide">Slider <input type="range" id="c-slider" min="0" max="100" value="50"></label>
  <label><input type="checkbox" id="c-boxes"> Boxes</label>
  <label><input type="checkbox" id="c-tex" checked> Texture</label>
  <label>Width <input type="range" id="c-zoom" min="300" max="1400" value="620"></label>
</header>
<section class="cmp-fonts" id="c-fonts" aria-label="Fonts per role"></section>
<main class="cmp-main" id="c-main"></main>
<script id="c-data" type="application/json">${JSON.stringify({ issues: list, candidates: cfg.fontCandidates, fonts: cfg.fonts }).replace(/</g, '\\u003c')}</script>`;
  return shell({ title: 'Compare (dev)', description: 'Rendered page against scan', canonical: abs('compare.html'), rel: '', bodyClass: 'comparepage', body, scripts: ['compare.js'] });
}

// ---------------------------------------------------------------- write
/** Drop what an earlier build left behind. Files are overwritten in place, so a running preview never sees a gap. */
function sweep(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { sweep(p); if (!fs.readdirSync(p).length) fs.rmSync(p, { recursive: true, force: true }); } else if (!written.has(path.resolve(p))) fs.rmSync(p, { force: true }); } }
const written = new Set();
function write(rel, data) { const f = path.join(DIST, rel); written.add(path.resolve(f)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); }

const byEd = {};
for (const i of issues) (byEd[i.edition] ||= []).push(i);
for (const ed in byEd) byEd[ed].sort((a, b) => b.number - a.number);

for (const issue of issues) {
  if (issue.draft) warn(`${issue.id} is still a draft ("draft": true in content/${issue.id}.json)`);
  const list = byEd[issue.edition];
  const k = list.indexOf(issue);
  const sib = { newer: list[k - 1] || null, older: list[k + 1] || null };
  write(path.join(issueUrl(issue), 'index.html'), readerPage(issue, sib));
  write(path.join(issueUrl(issue), 'issue.md'), issueMd(issue));
  if (fs.existsSync(cardFile(issue))) write(`assets/cards/${issue.id}.jpg`, fs.readFileSync(cardFile(issue)));
  else warn(`${issue.id} has no link preview yet, so it shares the general one. Make it with: node tools/cards.mjs ${issue.id}`);
  if (!process.env.CI) write(`cards/${issue.id}.html`, cardPage(issue)); // local only
}
write('index.html', standPage(byEd));
if (!process.env.CI) write('compare.html', comparePage()); // local only

// assets
const css = fs.readdirSync(path.join(SRC, 'css')).filter((f) => f.endsWith('.css')).sort().map((f) => `/* ${f} */\n` + fs.readFileSync(path.join(SRC, 'css', f), 'utf8')).join('\n');
write('assets/site.css', css);
write('assets/icon.svg', iconSvg());
write('assets/footer.svg', PLATE.land);
PLATE.water.forEach((w, i) => write(`assets/footer-water-${i + 1}.svg`, w));
for (const f of ['icon-64.png', 'icon-180.png', 'thumb.png', 'nate-window.webp']) { const p = path.join(SRC, 'art', f); if (fs.existsSync(p)) write('assets/' + f, fs.readFileSync(p)); }
for (const f of fs.readdirSync(path.join(SRC, 'js')).filter((f) => f.endsWith('.js'))) write('assets/' + f, fs.readFileSync(path.join(SRC, 'js', f)));
if (!fs.existsSync(path.join(SRC, 'js', 'desk.js'))) write('assets/desk.js', '');
for (const f of LOCAL) { const to = path.join(DIST, 'assets', f); written.add(path.resolve(to)); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'content', f), to); }
write('assets/editions.json', JSON.stringify({ editions: cfg.editions, sheetAspect: cfg.sheetAspect }));

// search & AI files
const urls = ['', ...issues.map(issueUrl)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => {
  const i = issues.find((x) => issueUrl(x) === u);
  return `  <url><loc>${esc(abs(u))}</loc>${i && i.date ? `<lastmod>${i.date}</lastmod>` : ''}</url>`;
}).join('\n')}\n</urlset>\n`);
write('robots.txt', cfg.indexable ? `User-agent: *\nAllow: /\n\nSitemap: ${abs('sitemap.xml')}\n` : `# Concept build: not for indexing (site.config.json indexable=false)\nUser-agent: *\nDisallow: /\n\nSitemap: ${abs('sitemap.xml')}\n`);
write('llms.txt', `# ${cfg.siteTitle}\n\n> Unofficial concept: every issue of the Corgi Times recreated as live text. ${cfg.footer}\n\n` +
  Object.keys(byEd).map((ed) => `## ${cfg.editions[ed]?.name || ed}\n\n${byEd[ed].map((i) => `- [No. ${i.number}: ${i.title || ''} (${dateLabel(i)})](${abs(issueUrl(i) + 'issue.md')}): ${i.pages.length} pages`).join('\n')}`).join('\n\n') + '\n');

sweep(DIST);
console.log(`built ${issues.length} issues, ${issues.reduce((n, i) => n + i.pages.length, 0)} pages -> dist/`);
for (const w of warnings) console.warn('warn:', w);
