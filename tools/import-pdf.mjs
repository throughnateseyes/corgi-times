#!/usr/bin/env node
// PDF in, draft issue out. The site itself stays zero-dependency; only this importer needs
// Python 3 with PyMuPDF (https://pypi.org/project/PyMuPDF/), kept in .venv-pdf/ inside the repo.
//
//   node tools/import-pdf.mjs --setup                      one time: makes .venv-pdf and installs PyMuPDF
//   node tools/import-pdf.mjs issue.pdf --edition sf --number 21 --date 2027-01-20
//   node tools/import-pdf.mjs --look sf-21 2 [x y w h] [--boxes]   view a page or a zoomed part, boxes drawn
//   node tools/import-pdf.mjs --finish sf-21               when the draft is done: removes helper fields
//
// Import options: --date YYYY-MM-DD | --date-approx YYYY-MM, --title "...", --force (replace a draft),
// --max-long-edge 3400 (page image size cap in pixels).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, CONTENT, ISSUE_FILE, readConfig } from './lib.mjs';

const args = process.argv.slice(2);
const VENV = path.join(ROOT, '.venv-pdf');
const venvPy = process.platform === 'win32' ? path.join(VENV, 'Scripts', 'python.exe') : path.join(VENV, 'bin', 'python');
const say = (s) => console.log(s);
const fail = (s, code = 1) => { console.error(s); process.exit(code); };

function run(cmd, a, opts = {}) { return spawnSync(cmd, a, { encoding: 'utf8', ...opts }); }
function works(cmd, pre = []) { const r = run(cmd, [...pre, '-c', 'import sys; print(sys.version_info[0])']); return !r.error && r.status === 0 && r.stdout.trim() === '3'; }
function hasMuPdf(cmd, pre = []) { const r = run(cmd, [...pre, '-c', 'import pymupdf']); return !r.error && r.status === 0; }

/** Every Python 3 we can find, best first. */
function pythons() {
  const list = [];
  if (process.env.PYTHON) list.push([process.env.PYTHON, []]);
  if (fs.existsSync(venvPy)) list.push([venvPy, []]);
  list.push(['python3', []], ['python', []]);
  if (process.platform === 'win32') list.push(['py', ['-3']]);
  return list.filter(([c, pre]) => works(c, pre));
}

const HELP_MISSING = `
The PDF importer needs Python 3 and the PyMuPDF package. The site itself does not.

  1. If Python is missing, install Python 3 from https://www.python.org/downloads/
     (on Windows tick "Add python.exe to PATH").
  2. Then run, from the repo folder:
       node tools/import-pdf.mjs --setup
     This makes a private folder .venv-pdf/ and installs PyMuPDF there, nowhere else.
     By hand it is:
       python -m venv .venv-pdf
       ${process.platform === 'win32' ? '.venv-pdf\\Scripts\\python -m pip install pymupdf' : '.venv-pdf/bin/python -m pip install pymupdf'}

If neither works, Claude can still do the import without this tool: see "If the importer will not
run" in skills/issue-to-code/SKILL.md.`;

// ---------------------------------------------------------------- --setup
if (args[0] === '--setup') {
  if (fs.existsSync(venvPy) && hasMuPdf(venvPy)) { say('Ready: .venv-pdf has PyMuPDF.'); process.exit(0); }
  const found = pythons().filter(([c]) => c !== venvPy);
  if (!found.length) fail('No Python 3 found.' + HELP_MISSING, 2);
  const [py, pre] = found[0];
  say(`Making .venv-pdf with ${py} ${pre.join(' ')}`.trim());
  let r = run(py, [...pre, '-m', 'venv', VENV], { stdio: 'inherit' });
  if (r.status !== 0) fail('Could not make .venv-pdf.' + HELP_MISSING, 2);
  say('Installing PyMuPDF into .venv-pdf (a few minutes, a few hundred MB)');
  r = run(venvPy, ['-m', 'pip', 'install', '--disable-pip-version-check', 'pymupdf'], { stdio: 'inherit' });
  if (r.status !== 0 || !hasMuPdf(venvPy)) fail('PyMuPDF did not install.' + HELP_MISSING, 2);
  say('Ready. Now run: node tools/import-pdf.mjs <file.pdf> --edition sf --number <no> --date <YYYY-MM-DD>');
  process.exit(0);
}

// ---------------------------------------------------------------- --finish
if (args[0] === '--finish') {
  const id = args[1] || '';
  const file = path.join(CONTENT, id + '.json');
  if (!ISSUE_FILE.test(id + '.json') || !fs.existsSync(file)) fail(`No content/${id}.json. Use the issue id, for example: --finish sf-21`);
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const todo = [];
  if (!d.title) todo.push('issue title is empty');
  for (const p of d.pages || []) {
    if (!p.name) todo.push(`page ${p.n} has no name`);
    for (const b of p.blocks || []) {
      delete b.pdfFont; delete b.pdfLines;
      if (b.type === 'image' && !b.decorative && !String(b.alt || '').trim()) todo.push(`page ${p.n}: image at ${JSON.stringify(b.box)} has no alt text`);
    }
  }
  if (todo.length) { say('Not finished yet:'); for (const t of todo) say('  - ' + t); fail('\nFix these in the content file, then run --finish again.'); }
  delete d.draft;
  fs.writeFileSync(file, JSON.stringify(d, null, 1) + '\n');
  say(`content/${id}.json: helper fields removed, no longer a draft. Now run: node tools/validate.mjs`);
  process.exit(0);
}

// ---------------------------------------------------------------- --look
if (args[0] === '--look') {
  const ok = pythons().find(([c, pre]) => hasMuPdf(c, pre));
  if (!ok) fail('PyMuPDF is not installed.' + HELP_MISSING, 3);
  const r = run(ok[0], [...ok[1], '-I', path.join(ROOT, 'tools', 'import-pdf.py'), 'look', ...args.slice(1)], { stdio: 'inherit', cwd: ROOT });
  process.exit(r.status ?? 1);
}

// ---------------------------------------------------------------- import
const pdf = args.find((a) => !a.startsWith('--') && /\.pdf$/i.test(a));
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
if (!pdf) fail('Usage: node tools/import-pdf.mjs <file.pdf> --edition sf --number 21 --date 2027-01-20\n       node tools/import-pdf.mjs --setup\n       node tools/import-pdf.mjs --finish sf-21');
if (!fs.existsSync(pdf)) fail(`Cannot find ${pdf}`);
const edition = opt('--edition'), number = opt('--number');
const cfg = readConfig();
if (!edition || !cfg.editions[edition]) fail(`--edition must be one of: ${Object.keys(cfg.editions).join(', ')}`);
if (!/^\d+$/.test(number || '')) fail('--number must be the issue number printed on the cover, for example --number 21');
if (!ISSUE_FILE.test(`${edition}-${number}.json`)) fail(`"${edition}" is not an edition tools/lib.mjs knows yet (ISSUE_FILE).`);
if (!opt('--date') && !opt('--date-approx')) say('note: no --date given. If the cover prints no day, use --date-approx YYYY-MM.');

const ok = pythons().find(([c, pre]) => hasMuPdf(c, pre));
if (!ok) fail('PyMuPDF is not installed.' + HELP_MISSING, 3);
const [py, pre] = ok;
const pass = args.map((a) => (a === pdf ? path.resolve(a) : a));
const r = run(py, [...pre, '-I', path.join(ROOT, 'tools', 'import-pdf.py'), ...pass], { stdio: 'inherit', cwd: ROOT });
if (r.status === 0) say(`\nNext: finish content/${edition}-${number}.json by reading the page images (skills/issue-to-code/SKILL.md, step 3).`);
process.exit(r.status ?? 1);
