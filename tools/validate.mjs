#!/usr/bin/env node
// node tools/validate.mjs  ->  checks every content/<edition>-<no>.json. Exit 1 on errors.
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT, listIssueFiles, solveSudoku, findWord } from './lib.mjs';

let errors = 0, warnings = 0;
const err = (f, m) => { errors++; console.log(`ERROR ${f}: ${m}`); };
const wrn = (f, m) => { warnings++; console.log(`warn  ${f}: ${m}`); };
const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && isFinite(v));
const inside = (b, W, H, tol = 2) => b[0] >= -tol && b[1] >= -tol && b[2] > 0 && b[3] > 0 && b[0] + b[2] <= W + tol && b[1] + b[3] <= H + tol;

for (const f of listIssueFiles()) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(CONTENT, f), 'utf8')); } catch (e) { err(f, `invalid JSON: ${e.message}`); continue; }
  const notes = (d.notes || []).join(' ').toLowerCase();
  for (const k of ['id', 'edition', 'number', 'pages']) if (d[k] == null) err(f, `missing ${k}`);
  if (!d.date && !d.dateApprox) wrn(f, 'no date or dateApprox');
  if (d.draft) wrn(f, 'still a draft: finish it, then run node tools/import-pdf.mjs --finish ' + d.id);
  const local = (w, k, v) => { if (typeof v === 'string' && !/^https?:\/\//.test(v) && v.startsWith('scans/') && !fs.existsSync(path.join(CONTENT, v))) err(w, `${k} file content/${v} not found`); };
  for (const p of d.pages || []) {
    const where = `${f} p${p.n}`;
    if (!Array.isArray(p.size) || p.size.length !== 2) { err(where, 'size missing'); continue; }
    const [W, H] = p.size;
    if (!p.scan) err(where, 'scan missing');
    local(where, 'scan', p.scan);
    (p.blocks || []).forEach((b, i) => {
      const w = `${where} b${i} ${b.type}${b.kind ? ':' + b.kind : ''}`;
      if (!isBox(b.box)) { err(w, 'box missing or malformed'); return; }
      if (!inside(b.box, W, H)) err(w, `box ${JSON.stringify(b.box)} outside page ${W}x${H}`);
      for (const k of ['crop']) if (b[k] && (!isBox(b[k]) || !inside(b[k], W, H))) err(w, `${k} outside page`);
      for (const pn of b.panels || []) { if (!isBox(pn.crop) || !inside(pn.crop, W, H)) err(w, 'panel crop outside page'); local(w, 'panel src', pn.src); }
      local(w, 'src', b.src);
      if (b.srcBox && !isBox(b.srcBox)) err(w, 'srcBox must be [x,y,w,h]');
      if (b.type === 'image' && !b.decorative && !b.alt) wrn(w, 'image without alt');
      if (b.type === 'puzzle' && b.kind === 'sudoku') {
        const g = b.grid || [];
        if (g.length !== 9 || g.some((r) => String(r).length !== 9)) { err(w, 'grid must be 9 strings of 9'); return; }
        const { count, solution } = solveSudoku(g);
        if (count === 0) err(w, 'sudoku has no solution');
        else if (count > 1) err(w, 'sudoku is not uniquely solvable');
        if (b.solution) {
          const s = b.solution.join('');
          if (s.length !== 81) err(w, 'solution must be 9x9');
          else {
            g.join('').split('').forEach((c, k) => { if (c !== '.' && c !== s[k]) err(w, `given ${c} at ${k} disagrees with solution`); });
            if (solution && solution.join('') !== s) err(w, 'solution differs from the unique solution');
          }
        }
      }
      if (b.type === 'puzzle' && b.kind === 'wordsearch') {
        const g = b.grid || [];
        if (new Set(g.map((r) => r.length)).size > 1) err(w, 'word-search rows have unequal length');
        for (const word of b.words || []) if (!findWord(g, word)) {
          if (notes.includes(word.toLowerCase())) wrn(w, `"${word}" not findable (noted)`);
          else err(w, `"${word}" not findable and not in notes`);
        }
      }
    });
  }
  console.log(`checked ${f}`);
}
console.log(`${errors} errors, ${warnings} warnings`);
process.exit(errors ? 1 : 0);
