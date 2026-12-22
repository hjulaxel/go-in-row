/**
 * Map a pointer event inside a wrapper around <Board> to a board index.
 * Used by edit mode, where occupied points must be clickable too (the
 * Board itself only reports clicks on empty points).
 *
 * The Board puts point (0,0) at the SVG origin and starts its viewBox at minus
 * the top/left margin, so this stays correct with or without coordinates and
 * for themes whose margins differ per side.
 */
export function pointFromEvent(e: { currentTarget: Element; clientX: number; clientY: number }, size: number): number | null {
  const svg = e.currentTarget.querySelector('svg');
  if (!svg) return null;
  const ctm = svg.getScreenCTM();
  const vb = svg.viewBox.baseVal;
  if (!ctm || !vb || !vb.width) return null;
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const p = pt.matrixTransform(ctm.inverse());
  const x = Math.round(p.x);
  const y = Math.round(p.y);
  if (x < 0 || y < 0 || x >= size || y >= size) return null;
  return y * size + x;
}
