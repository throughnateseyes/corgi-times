// One rule for how big the paper is and where it sits, shared by the front page (which opens a
// paper) and the reader (which continues from exactly the same place).
export const ASPECT = 0.7071;
export const BAR = 56;      // height of the reader's top bar
export const MARGIN = 18;

/** Page size and spread position inside an area w by h. Single: one page on its own (phones). */
export function sheetIn(w, h, single = false) {
  const m = single ? 10 : MARGIN;
  const vw = w - m * 2, vh = h - m * 2;
  const ph = Math.floor(Math.max(200, single ? Math.min(vh, vw / ASPECT) : Math.min(vh, (vw - 60) / (2 * ASPECT))));
  const pw = Math.round(ph * ASPECT);
  const bw = single ? pw : pw * 2;
  return { pw, ph, bw, left: Math.round((w - bw) / 2), top: Math.round((h - ph) / 2) };
}
/** Where a front page rests in the reader, in viewport pixels. */
export function coverRect(W, H) {
  const s = sheetIn(W, H - BAR);
  return { x: s.left + s.pw / 2, y: BAR + s.top, pw: s.pw, ph: s.ph };
}
