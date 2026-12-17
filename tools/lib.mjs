// Shared helpers for build.mjs and validate.mjs. Zero dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONTENT = path.join(ROOT, 'content');
export const ISSUE_FILE = /^(sf|london)-(\d+)\.json$/;

export function readConfig() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
}

/** Every content/<edition>-<no>.json, picked up by name. New files need no code change. */
export function listIssueFiles() {
  if (!fs.existsSync(CONTENT)) return [];
  return fs.readdirSync(CONTENT).filter((f) => ISSUE_FILE.test(f)).sort();
}

export function loadIssues({ onError } = {}) {
  const out = [];
  for (const f of listIssueFiles()) {
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(CONTENT, f), 'utf8')));
    } catch (e) {
      if (onError) onError(f, e); else throw e;
    }
  }
  return out;
}

// ---------- sudoku ----------
export function parseGrid(rows) {
  return rows.join('').split('').map((c) => (c >= '1' && c <= '9' ? +c : 0));
}
function okAt(a, i, v) {
  const r = Math.floor(i / 9), c = i % 9;
  for (let k = 0; k < 9; k++) if (a[r * 9 + k] === v || a[k * 9 + c] === v) return false;
  const br = r - (r % 3), bc = c - (c % 3);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (a[(br + y) * 9 + bc + x] === v) return false;
  return true;
}
/** Returns {count (capped at 2), solution} */
export function solveSudoku(rows) {
  const a = parseGrid(rows);
  let count = 0, solution = null;
  (function go() {
    const i = a.indexOf(0);
    if (i < 0) { count++; if (!solution) solution = a.slice(); return count > 1; }
    for (let v = 1; v <= 9; v++) if (okAt(a, i, v)) { a[i] = v; if (go()) return true; a[i] = 0; }
    return false;
  })();
  return { count, solution };
}

// ---------- word search ----------
const DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]];
export function findWord(grid, word) {
  const w = word.replace(/[^A-Za-z]/g, '').toUpperCase();
  const H = grid.length;
  for (let r = 0; r < H; r++) for (let c = 0; c < grid[r].length; c++) for (const [dr, dc] of DIRS) {
    let k = 0;
    for (; k < w.length; k++) {
      const y = r + dr * k, x = c + dc * k;
      if (y < 0 || y >= H || x < 0 || x >= grid[y].length || grid[y][x].toUpperCase() !== w[k]) break;
    }
    if (k === w.length) return { r, c, dr, dc, len: w.length };
  }
  return null;
}

/** Bus route pages behave as loose slips in every issue (build rule, content untouched). */
export function sheetFor(page) {
  const name = String(page.name || '');
  const heads = (page.blocks || []).filter((b) => b && b.type === 'heading').map((b) => b.text || '').join(' ');
  if (/bus route/i.test(name) || /bus route/i.test(heads)) return 'insert-slip';
  return page.sheet || 'full';
}
