// One rule for how big the paper is and where it sits, shared by the front page (which opens a
// paper) and the reader (which continues from exactly the same place).
export const ASPECT = 0.7071;
export const STRIPS = 18;
export const MARGIN = 14;
export const SIDE = 136;    // room at each side for the controls, on wide windows
export const FOOT = 48;     // room under the paper for them, on squarer ones

/** Wide windows keep the controls beside the paper. Matches the .side rule in 00-base.css. */
export const beside = (w, h) => w >= 1000 && w / h >= 1.5;

/** Page size and spread position inside an area w by h. Single: one page on its own (phones). */
export function sheetIn(w, h, single = false) {
  const side = !single && beside(w, h);
  const m = single ? 10 : MARGIN;
  const vw = w - (side ? SIDE : m) * 2, vh = h - m * 2 - (single || side ? 0 : FOOT);
  const fit = Math.max(200, single ? Math.min(vh, vw / ASPECT) : Math.min(vh, (vw - 20) / (2 * ASPECT)));
  // a page turns in STRIPS slices: whole-pixel slices keep every letter exactly where it lands
  const pw = Math.floor((fit * ASPECT) / STRIPS) * STRIPS;
  const ph = Math.round(pw / ASPECT);
  const bw = single ? pw : pw * 2;
  return { pw, ph, bw, left: Math.round((w - bw) / 2), top: Math.round(m + (vh - ph) / 2) };
}
/** Where a front page rests in the reader, in viewport pixels. */
export function coverRect(W, H) {
  const s = sheetIn(W, H);
  return { x: s.left + s.pw / 2, y: s.top, pw: s.pw, ph: s.ph };
}
