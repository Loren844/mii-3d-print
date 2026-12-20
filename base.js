// Base (plinth) with an optional raised name, in millimetres, z up.
// Everything is a closed triangle soup (Float32Array of xyz per vertex).

export function footprintOf(pos, heightFrac = 0.1) {
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 2; i < pos.length; i += 3) { minZ = Math.min(minZ, pos[i]); maxZ = Math.max(maxZ, pos[i]); }
  const cut = minZ + (maxZ - minZ) * heightFrac;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, cx = 0, cy = 0, n = 0;
  for (let i = 0; i < pos.length; i += 3) {
    cx += pos[i]; cy += pos[i + 1]; n++;
    if (pos[i + 2] > cut) continue;
    x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]);
  }
  cx /= n; cy /= n; // rough centre of mass: keep it over the base
  x0 = Math.min(x0, cx - 2); x1 = Math.max(x1, cx + 2); y0 = Math.min(y0, cy - 2); y1 = Math.max(y1, cy + 2);
  return { x0, x1, y0, y1, minZ, maxZ };
}

// Raster text with a web font, trace it, return polygons in mm (y up), centred on 0,0.
export function textPolygons(text, heightMM, font, contours) {
  if (!text.trim()) return null;
  const ppm = 14, px = Math.round(heightMM * ppm / 0.72);
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
  x.font = `800 ${px}px ${font}`;
  const m = x.measureText(text);
  const asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
  const W = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 8, H = Math.ceil(asc + desc) + 8;
  c.width = W; c.height = H;
  x.font = `800 ${px}px ${font}`; x.fillStyle = '#000'; x.textBaseline = 'alphabetic';
  x.fillText(text, 4 + m.actualBoundingBoxLeft, 4 + asc);
  const d = x.getImageData(0, 0, W, H).data, vals = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) vals[i] = d[4 * i + 3];
  const polys = contours().size([W, H]).thresholds([127.5])(vals)[0].coordinates;
  const out = polys.map(poly => poly.map(r => cleanRing(r.slice(0, -1).map(([px_, py]) => [(px_ - W / 2) / ppm, -(py - H / 2) / ppm]))).filter(r => r.length >= 3)).filter(p => p.length);
  return { polys: out, w: W / ppm, h: H / ppm };
}

// drop duplicate and collinear points so earcut keeps every ring vertex (keeps walls and caps watertight)
export function cleanRing(r) {
  let pts = r.slice(), changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = out.length ? out[out.length - 1] : pts[pts.length - 1], b = pts[i], c = pts[(i + 1) % pts.length];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const same = Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
      if (same || Math.abs(cr) < 1e-12) { changed = true; continue; }
      out.push(b);
    }
    pts = out;
  }
  return pts;
}

function area(r) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

// outline of the shape shrunk inward by d, always the same number of points
function outline(shape, hx, hy, rc, d, N = 48) {
  const pts = [];
  if (shape === 'round' || shape === 'oval') {
    const a = hx - d, b = hy - d, n = N * 3;
    for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; pts.push([a * Math.cos(t), b * Math.sin(t)]); }
    return pts;
  }
  let C;
  if (shape === 'hex') {
    // flat edges at front and back; hy is the apothem, hx the half width at the points
    const R = (hy - rc) * 2 / Math.sqrt(3);
    C = [0, 60, 120, 180, 240, 300].map(a => [R * Math.cos(a * Math.PI / 180) * (hx - rc) / R, R * Math.sin(a * Math.PI / 180)]);
  } else C = [[hx - rc, -(hy - rc)], [hx - rc, hy - rc], [-(hx - rc), hy - rc], [-(hx - rc), -(hy - rc)]];
  const k = Math.max(4, Math.round(N / C.length));
  const r = Math.max(0.05, rc - d);
  for (let i = 0; i < C.length; i++) {
    const p = C[(i + C.length - 1) % C.length], c = C[i], q = C[(i + 1) % C.length];
    const n1 = Math.atan2(-(c[0] - p[0]), c[1] - p[1]), n2 = Math.atan2(-(q[0] - c[0]), q[1] - c[1]);
    let a1 = n1, a2 = n2; while (a2 < a1) a2 += Math.PI * 2;
    for (let j = 0; j <= k; j++) { const a = a1 + (a2 - a1) * j / k; pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  }
  return pts;
}

export function buildBase(o, libs) {
  const { earcut, contours } = libs;
  const T = o.thickness, f = Math.min(1.2, T / 3), ch = Math.min(0.5, T / 6);
  const fp = o.footprint, m = o.margin, gap = 2.5;
  let rect = { x0: fp.x0, x1: fp.x1, y0: fp.y0, y1: fp.y1 };
  let txt = null;
  if (o.name && o.name.trim()) {
    txt = textPolygons(o.name.trim(), o.textHeight, o.font, contours);
    const ty = rect.y0 - gap - txt.h / 2, tx = (rect.x0 + rect.x1) / 2;
    txt.cx = tx; txt.cy = ty;
    rect = { x0: Math.min(rect.x0, tx - txt.w / 2), x1: Math.max(rect.x1, tx + txt.w / 2), y0: ty - txt.h / 2, y1: rect.y1 };
  }
  const cx = (rect.x0 + rect.x1) / 2, cy = (rect.y0 + rect.y1) / 2;
  let hx = (rect.x1 - rect.x0) / 2 + m, hy = (rect.y1 - rect.y0) / 2 + m;
  const rc = Math.max(2.5, Math.min(hx, hy) * 0.25);
  let shape = o.shape;
  if (shape === 'round') { const r = Math.hypot(hx - m, hy - m) + m; hx = hy = r; }
  else if (shape === 'oval') { hx = (hx - m) * Math.SQRT2 + m; hy = (hy - m) * Math.SQRT2 + m; }
  else if (shape === 'hex') { const ix = hx - m, iy = hy - m; hy = Math.max(iy, (ix + iy / Math.sqrt(3)) * Math.sqrt(3) / 2) + m; hx = Math.max(hx, hy * 2 / Math.sqrt(3)); }
  const minHalf = o.minHalf || 0; hx = Math.max(hx, minHalf); hy = Math.max(hy, minHalf);
  if (shape === 'round') hx = hy = Math.max(hx, hy);

  const out = [];
  const tri = (a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  // rings bottom -> top: chamfer, straight wall, rounded top edge
  const rings = [[0, ch], [ch, 0], [T - f, 0]];
  for (let k = 1; k <= 5; k++) { const t = k / 5 * Math.PI / 2; rings.push([T - f + f * Math.sin(t), f * (1 - Math.cos(t))]); }
  const R = rings.map(([z, d]) => outline(shape, hx, hy, rc, d).map(([x, y]) => [x + cx, y + cy, z]));
  const n = R[0].length;
  for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < n; i++) {
    const a = R[j][i], b = R[j][(i + 1) % n], c = R[j + 1][(i + 1) % n], d = R[j + 1][i];
    tri(a, b, c); tri(a, c, d);
  }
  const cap = (ring, up) => {
    const flat = ring.flatMap(p => [p[0], p[1]]), t = earcut(flat);
    for (let i = 0; i < t.length; i += 3) up ? tri(ring[t[i]], ring[t[i + 1]], ring[t[i + 2]]) : tri(ring[t[i]], ring[t[i + 2]], ring[t[i + 1]]);
  };
  cap(R[R.length - 1], true); cap(R[0], false);
  const base = new Float32Array(out);

  // raised name
  let text = null;
  if (txt) {
    const tout = [], tt = (a, b, c) => tout.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    const z0 = T - 0.4, z1 = T + o.textRelief;
    for (const poly of txt.polys) {
      const rings2 = poly.map((r, k) => { const s = area(r) > 0; return (k === 0) === s ? r : r.slice().reverse(); }); // outer CCW, holes CW
      const pts = rings2.flat().map(([x, y]) => [x + txt.cx, y + txt.cy]);
      const flat = pts.flat(), holes = []; let acc = 0;
      rings2.forEach((r, k) => { if (k) holes.push(acc); acc += r.length; });
      const t = earcut(flat, holes.length ? holes : null);
      for (let i = 0; i < t.length; i += 3) {
        const [a, b, c] = [pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]];
        const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
        const [p, q] = ccw ? [b, c] : [c, b];
        tt([a[0], a[1], z1], [p[0], p[1], z1], [q[0], q[1], z1]);
        tt([a[0], a[1], z0], [q[0], q[1], z0], [p[0], p[1], z0]);
      }
      for (const r of rings2) for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const A0 = [a[0] + txt.cx, a[1] + txt.cy, z0], B0 = [b[0] + txt.cx, b[1] + txt.cy, z0], A1 = [A0[0], A0[1], z1], B1 = [B0[0], B0[1], z1];
        tt(A0, B0, B1); tt(A0, B1, A1);
      }
    }
    text = new Float32Array(tout);
  }
  return { base, text, size: [hx * 2, hy * 2], center: [cx, cy] };
}
