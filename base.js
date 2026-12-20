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
  const out = polys.map(poly => unpinch(jitter(poly.map(r => cleanRing(spaceRing(smoothRing(r.slice(0, -1).map(([px_, py]) => [(px_ - W / 2) / ppm, -(py - H / 2) / ppm]), 1), 0.5 / ppm))).filter(r => r.length >= 3), 0.02 / ppm))).filter(p => p.length);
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


// Contour points sit on a half-pixel grid, so many are exactly collinear without being neighbours;
// earcut can then run a diagonal through one of them (T-junction -> crossing walls). A tiny,
// deterministic jitter (about 1/100 pixel) breaks those exact alignments.
function jitter(rings, amp) {
  let k = 0;
  return rings.map(r => r.map(([x, y]) => { k++; const a = Math.sin(k * 12.9898) * 43758.5453, b = Math.sin(k * 78.233) * 12543.1234; return [x + (a - Math.floor(a) - 0.5) * amp, y + (b - Math.floor(b) - 0.5) * amp]; }));
}

function unpinch(rings, eps = 1e-6) {
  // points that touch another point or another segment of the polygon (figure-8, hole touching
  // the outline): nudge them a little toward the inside of their own ring so walls never cross
  const segs = [];
  rings.forEach((r, ri) => r.forEach((p, i) => segs.push([ri, i, p, r[(i + 1) % r.length]])));
  const d2 = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); const x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1]; return x * x + y * y; };
  return rings.map((r, ri) => r.map((p, i) => {
    const n = r.length;
    let touch = false;
    for (const [sr, si, a, b] of segs) {
      if (sr === ri && (si === i || (si + 1) % n === i)) continue; // its own two segments
      if (Math.abs(p[0] - a[0]) > 1e3 * eps && Math.abs(p[0] - b[0]) > 1e3 * eps && (p[0] - a[0]) * (p[0] - b[0]) > 0) continue; // quick reject
      if (d2(p, a, b) < eps * eps) { touch = true; break; }
    }
    if (!touch) return p;
    const a = r[(i + n - 1) % n], b = r[(i + 1) % n], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    return [p[0] + (mx - p[0]) * 0.2, p[1] + (my - p[1]) * 0.2];
  }));
}

function smoothRing(r, it) { let p = r; for (let k = 0; k < it; k++) p = p.map((q, i) => { const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length]; return [q[0] * 0.5 + (a[0] + b[0]) * 0.25, q[1] * 0.5 + (a[1] + b[1]) * 0.25]; }); return p; }
function spaceRing(r, min) { const out = [r[0]]; for (let i = 1; i < r.length; i++) { const q = out[out.length - 1]; if (Math.hypot(r[i][0] - q[0], r[i][1] - q[1]) >= min) out.push(r[i]); } while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < min) out.pop(); return out; }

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


// ===================================================================================
// Closed solids, millimetres, z up. Every builder pushes triangles into a Mesh.
class Mesh {
  constructor() { this.a = []; }
  tri(p, q, r) { this.a.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]); }
  f32() { return new Float32Array(this.a); }
}
// rings: arrays of [x,y,z] with the same count, counter-clockwise seen from above, bottom first.
// Bottom and top rings must be flat (constant z); they are closed with earcut.
function ringsSolid(M, R, earcut) {
  const n = R[0].length;
  for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < n; i++) {
    const a = R[j][i], b = R[j][(i + 1) % n], c = R[j + 1][(i + 1) % n], d = R[j + 1][i];
    M.tri(a, b, c); M.tri(a, c, d);
  }
  const cap = (ring, up) => {
    const t = earcut(ring.flatMap(p => [p[0], p[1]]));
    for (let i = 0; i < t.length; i += 3) up ? M.tri(ring[t[i]], ring[t[i + 1]], ring[t[i + 2]]) : M.tri(ring[t[i]], ring[t[i + 2]], ring[t[i + 1]]);
  };
  cap(R[R.length - 1], true); cap(R[0], false);
}
const ccw = r => area(r) > 0 ? r : r.slice().reverse();
const prism = (M, poly, z0, z1, earcut) => { const p = ccw(poly); ringsSolid(M, [p.map(([x, y]) => [x, y, z0]), p.map(([x, y]) => [x, y, z1])], earcut); };
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const box = (M, x0, y0, z0, x1, y1, z1, earcut) => prism(M, rect(x0, y0, x1, y1), z0, z1, earcut);
function cylinder(M, cx, cy, r, z0, z1, earcut, n = 48) { const p = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; p.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); } prism(M, p, z0, z1, earcut); }
function cone(M, cx, cy, r, z0, h, n = 72) {
  const ring = [], apex = [cx, cy, z0 + h], c = [cx, cy, z0];
  for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; ring.push([cx + r * Math.cos(t), cy + r * Math.sin(t), z0]); }
  for (let i = 0; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; M.tri(a, b, apex); M.tri(b, a, c); }
}
function sphere(M, cx, cy, cz, r, nLat = 24, nLon = 40) {
  const P = (i, j) => { const th = i / nLat * Math.PI, ph = j / nLon * Math.PI * 2; return [cx + r * Math.sin(th) * Math.cos(ph), cy + r * Math.sin(th) * Math.sin(ph), cz + r * Math.cos(th)]; };
  const top = [cx, cy, cz + r], bot = [cx, cy, cz - r];
  for (let j = 0; j < nLon; j++) {
    M.tri(top, P(1, j), P(1, j + 1));
    for (let i = 1; i < nLat - 1; i++) { const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1); M.tri(a, b, c); M.tri(a, c, d); }
    M.tri(bot, P(nLat - 1, j + 1), P(nLat - 1, j));
  }
}
// raised text: polygons in (u,v) mm, placed with a frame {o, ex, ey, n} (ex x ey = n points outward),
// from d0 (inside the support) to d1 (relief)
function textSolid(M, polys, F, d0, d1, earcut) {
  const P = (u, v, d) => [F.o[0] + u * F.ex[0] + v * F.ey[0] + d * F.n[0], F.o[1] + u * F.ex[1] + v * F.ey[1] + d * F.n[1], F.o[2] + u * F.ex[2] + v * F.ey[2] + d * F.n[2]];
  for (const poly of polys) {
    const rings = poly.map((r, k) => { const s = area(r) > 0; return (k === 0) === s ? r : r.slice().reverse(); }); // outer CCW, holes CW
    const pts = rings.flat(), flat = pts.flat(), holes = []; let acc = 0;
    rings.forEach((r, k) => { if (k) holes.push(acc); acc += r.length; });
    const t = earcut(flat, holes.length ? holes : null);
    for (let i = 0; i < t.length; i += 3) {
      let [a, b, c] = [pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]];
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
      M.tri(P(a[0], a[1], d1), P(b[0], b[1], d1), P(c[0], c[1], d1));
      M.tri(P(a[0], a[1], d0), P(c[0], c[1], d0), P(b[0], b[1], d0));
    }
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      M.tri(P(a[0], a[1], d0), P(b[0], b[1], d0), P(b[0], b[1], d1)); M.tri(P(a[0], a[1], d0), P(b[0], b[1], d1), P(a[0], a[1], d1));
    }
  }
}
function pointIn(p, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// rounded slab of a base shape: rings bottom -> top with a chamfer under and a fillet on top
function slab(M, shape, hx, hy, rc, cx, cy, z0, z1, earcut, ch = 0.5, f = 1.2) {
  const T = z1 - z0; f = Math.min(f, T / 3); ch = Math.min(ch, T / 6);
  const rings = [[0, ch], [ch, 0], [T - f, 0]];
  for (let k = 1; k <= 5; k++) { const t = k / 5 * Math.PI / 2; rings.push([T - f + f * Math.sin(t), f * (1 - Math.cos(t))]); }
  ringsSolid(M, rings.map(([z, d]) => outline(shape, hx, hy, rc, d).map(([x, y]) => [x + cx, y + cy, z0 + z])), earcut);
  return outline(shape, hx, hy, rc, f).map(([x, y]) => [x + cx, y + cy]); // flat top area
}
// rock: irregular outline, sloped flanks, flat top
function rock(M, hx, hy, cx, cy, z0, z1, seed, earcut) {
  const r = rng(seed), ph = [r(), r(), r(), r()].map(v => v * 6.283), n = 96, T = z1 - z0;
  const wob = t => 1 + 0.06 * Math.sin(3 * t + ph[0]) + 0.04 * Math.sin(5 * t + ph[1]) + 0.025 * Math.sin(9 * t + ph[2]);
  const levels = [[0, 4.5], [0.3, 3.2], [0.6, 1.8], [0.85, 0.6], [1, 0]].map(([k, e]) => [k * T, e]);
  const R = levels.map(([z, e], li) => { const out = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, w = wob(t) * (1 + 0.02 * Math.sin(7 * t + li * 1.7 + ph[3])); out.push([cx + (hx * w + e) * Math.cos(t), cy + (hy * w + e) * Math.sin(t), z0 + z]); } return out; });
  ringsSolid(M, R, earcut);
  return R[R.length - 1].map(([x, y]) => [x, y]);
}

// ----- textures on the top surface (raised a little, own colour)
function texture(M, kind, top, z, excl, seed, earcut) {
  const inside = p => pointIn(p, top) && !excl.some(e => p[0] > e[0] && p[0] < e[2] && p[1] > e[1] && p[1] < e[3]);
  const allIn = pts => pts.every(inside);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const [x, y] of top) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const r = rng(seed);
  // x-intervals of a horizontal band [ya, yb] that lie inside the outline and outside excluded boxes
  const band = (ya, yb) => {
    const xs = y => { const out = []; for (let i = 0, j = top.length - 1; i < top.length; j = i++) { const a = top[i], c = top[j]; if ((a[1] > y) !== (c[1] > y)) out.push(a[0] + (y - a[1]) * (c[0] - a[0]) / (c[1] - a[1])); } out.sort((p, q) => p - q); return out.length >= 2 ? [out[0], out[out.length - 1]] : null; };
    const A = xs(ya + 0.01), B = xs(yb - 0.01); if (!A || !B) return [];
    let iv = [[Math.max(A[0], B[0]), Math.min(A[1], B[1])]];
    for (const e of excl) if (e[1] < yb && e[3] > ya) iv = iv.flatMap(([u, v]) => [[u, Math.min(v, e[0])], [Math.max(u, e[2]), v]]);
    return iv.filter(([u, v]) => v - u > 1.5);
  };
  if (kind === 'damier') {
    const s = 6;
    for (let i = 0, x = x0; x < x1; x += s, i++) for (let j = 0, y = y0; y < y1; y += s, j++) {
      if ((i + j) % 2) continue;
      const q = rect(x, y, x + s, y + s); if (allIn(q)) prism(M, q, z - 0.3, z + 0.6, earcut);
    }
  } else if (kind === 'paves' || kind === 'parquet') {
    // rows of stones / planks, cut at the edge of the top surface
    const pav = kind === 'paves', h = pav ? 4.2 : 3.2, g = pav ? 0.9 : 0.5, hz = pav ? 0.5 : 0.4;
    for (let j = 0, y = y0; y < y1; y += h, j++) for (const [u, v] of band(y + g / 2, y + h - g / 2)) {
      let x = pav ? x0 - (j % 2) * 3.5 : x0 - r() * 20;
      while (x < v) {
        const L = pav ? 7 : 14 + r() * 16, a = Math.max(x + g / 2, u), c = Math.min(x + L - g / 2, v);
        if (c - a > 1.2) prism(M, rect(a, y + g / 2, c, y + h - g / 2), z - 0.3, z + hz, earcut);
        x += L;
      }
    }
  } else if (kind === 'herbe') {
    const area_ = Math.abs(area(top)), n = Math.round(area_ / 5);
    for (let k = 0; k < n; k++) {
      const p = [x0 + r() * (x1 - x0), y0 + r() * (y1 - y0)]; if (!inside(p)) continue;
      const b = 0.7 + r() * 0.5, hgt = 1.4 + r() * 1.4, a = r() * Math.PI, lean = [(r() - 0.5) * 0.8, (r() - 0.5) * 0.8];
      const q = [0, 1, 2, 3].map(i => [p[0] + b * Math.cos(a + i * Math.PI / 2), p[1] + b * Math.sin(a + i * Math.PI / 2), z - 0.3]);
      if (!q.every(inside)) continue;
      const apex = [p[0] + lean[0], p[1] + lean[1], z + hgt];
      for (let i = 0; i < 4; i++) M.tri(q[i], q[(i + 1) % 4], apex);
      M.tri(q[0], q[2], q[1]); M.tri(q[0], q[3], q[2]);
    }
  }
}

// ----- decorations, sized from the Mii height H, standing on z, facing the front (-y)
const DECOR = {
  sapin: H => ({ w: 0.34 * H, d: 0.34 * H }),
  ballon: H => ({ w: 0.15 * H, d: 0.15 * H }),
  banc: H => ({ w: 0.42 * H, d: 0.16 * H }),
  panneau: H => ({ w: 0.36 * H, d: 0.08 * H }),
};
function decor(kind, cx, cy, z, H, G, o, libs) {
  const { earcut } = libs, g = k => G[k] || (G[k] = new Mesh());
  if (kind === 'sapin') {
    cylinder(g('tronc'), cx, cy, 0.04 * H, z - 0.3, z + 0.14 * H, earcut, 32);
    cone(g('feuillage'), cx, cy, 0.17 * H, z + 0.1 * H, 0.22 * H);
    cone(g('feuillage'), cx, cy, 0.135 * H, z + 0.22 * H, 0.2 * H);
    cone(g('feuillage'), cx, cy, 0.1 * H, z + 0.33 * H, 0.18 * H);
  } else if (kind === 'ballon') {
    const r = 0.07 * H; sphere(g('ballon'), cx, cy, z + r - 0.5, r);
  } else if (kind === 'banc') {
    const w = 0.42 * H, d = 0.13 * H, sh = 0.11 * H, t = 0.025 * H, M = g('banc');
    box(M, cx - w / 2, cy - d / 2, z + sh, cx + w / 2, cy + d / 2, z + sh + t, earcut); // seat
    for (const sx of [-1, 1]) box(M, cx + sx * (w / 2 - 0.05 * H) - 0.02 * H, cy - d / 2 + 0.01 * H, z - 0.3, cx + sx * (w / 2 - 0.05 * H) + 0.02 * H, cy + d / 2 - 0.01 * H, z + sh + 0.2, earcut); // legs
    box(M, cx - w / 2, cy + d / 2 - t, z + sh + t - 0.2, cx + w / 2, cy + d / 2, z + sh + 0.17 * H, earcut); // back
  } else if (kind === 'panneau') {
    const w = 0.34 * H, bh = 0.15 * H, t = 0.03 * H, ph = 0.32 * H, M = g('panneau');
    box(M, cx - 0.018 * H, cy - 0.018 * H, z - 0.3, cx + 0.018 * H, cy + 0.018 * H, z + ph - 0.2, earcut); // post
    const y0 = cy - t / 2 - 0.02 * H, bz = z + ph - 0.02 * H;
    box(M, cx - w / 2, y0, bz, cx + w / 2, y0 + t, bz + bh, earcut); // board
    const tx = o.signText && o.signText.trim() ? textPolygons(o.signText.trim(), Math.min(bh * 0.55, 9), o.font, libs.contours) : null;
    if (tx) {
      const k = Math.min(1, (w - 2) / tx.w);
      const polys = tx.polys.map(p => p.map(r => r.map(([u, v]) => [u * k, v * k])));
      textSolid(g('nom'), polys, { o: [cx, y0, bz + bh / 2], ex: [1, 0, 0], ey: [0, 0, 1], n: [0, -1, 0] }, -0.4, 0.7, earcut);
    }
  }
}

// ===================================================================================
// Base for one group of Miis. o: footprint, shape, style ('simple'|'trophee'|'rocher'),
// texture, textPlace ('top'|'front'), decor {kind: 'left'|'right'|'back'}, H (Mii height, mm)...
// Returns { pieces: [{group, positions}], size:[w,d], top (z of the standing surface, before shift) }
export function buildBase(o, libs) {
  const { earcut, contours } = libs;
  const style = o.style || 'simple', H = o.H || 100;
  const G = {}; const g = k => G[k] || (G[k] = new Mesh());
  const fp = o.footprint, m = o.margin, gap = 2.5;
  let rect_ = { x0: fp.x0, x1: fp.x1, y0: fp.y0, y1: fp.y1 };
  const fcx = (fp.x0 + fp.x1) / 2, fcy = (fp.y0 + fp.y1) / 2;

  // text on the top: in front of the feet
  const name = (o.name || '').trim();
  const plaque = name && (o.textPlace === 'front' || style === 'trophee');
  let txt = null;
  if (name && !plaque) {
    txt = textPolygons(name, o.textHeight, o.font, contours);
    txt.cx = fcx; txt.cy = rect_.y0 - gap - txt.h / 2;
    rect_ = { x0: Math.min(rect_.x0, txt.cx - txt.w / 2), x1: Math.max(rect_.x1, txt.cx + txt.w / 2), y0: txt.cy - txt.h / 2, y1: rect_.y1 };
  }
  // decorations around the Miis
  const placed = [], sideUse = { left: 0, right: 0, back: 0 };
  for (const [kind, where] of Object.entries(o.decor || {})) {
    if (!where || where === 'none' || !DECOR[kind]) continue;
    const { w, d } = DECOR[kind](H);
    let cx, cy;
    if (where === 'left') { cx = fp.x0 - gap - w / 2 - sideUse.left; cy = fcy; sideUse.left += w + gap; }
    else if (where === 'right') { cx = fp.x1 + gap + w / 2 + sideUse.right; cy = fcy; sideUse.right += w + gap; }
    else { cy = fp.y1 + gap + d / 2; cx = fcx + (sideUse.back % 2 ? 1 : -1) * Math.ceil(sideUse.back / 2) * (w + gap) * (sideUse.back ? 1 : 0); sideUse.back++; }
    placed.push({ kind, cx, cy });
    rect_ = { x0: Math.min(rect_.x0, cx - w / 2), x1: Math.max(rect_.x1, cx + w / 2), y0: Math.min(rect_.y0, cy - d / 2), y1: Math.max(rect_.y1, cy + d / 2) };
  }

  const cx = (rect_.x0 + rect_.x1) / 2, cy = (rect_.y0 + rect_.y1) / 2;
  let hx = (rect_.x1 - rect_.x0) / 2 + m, hy = (rect_.y1 - rect_.y0) / 2 + m;
  let shape = style === 'rocher' ? (o.shape === 'round' ? 'round' : 'oval') : o.shape;
  if (shape === 'round') { const r = Math.hypot(hx - m, hy - m) + m; hx = hy = r; }
  else if (shape === 'oval') { hx = (hx - m) * Math.SQRT2 + m; hy = (hy - m) * Math.SQRT2 + m; }
  else if (shape === 'hex') { const ix = hx - m, iy = hy - m; hy = Math.max(iy, (ix + iy / Math.sqrt(3)) * Math.sqrt(3) / 2) + m; hx = Math.max(hx, hy * 2 / Math.sqrt(3)); }
  const minHalf = o.minHalf || 0; hx = Math.max(hx, minHalf); hy = Math.max(hy, minHalf);
  if (shape === 'round') hx = hy = Math.max(hx, hy);
  const rc = Math.max(2.5, Math.min(hx, hy) * 0.25);

  // body of the base; z = 0 is its bottom, Tz its standing surface
  const T = o.thickness;
  let top, Tz, front; // front: y of the front face at x = cx, and the height range there
  if (style === 'trophee') {
    const t1 = Math.max(3, T * 0.6), band = 1.6, t2 = Math.max(T, 5);
    slab(g('socle'), shape, hx + 5, hy + 5, rc + 5, cx, cy, 0, t1, earcut, 0.5, 1);
    slab(g('anneau'), shape, hx + 5.6, hy + 5.6, rc + 5.6, cx, cy, t1 - 0.3, t1 + band, earcut, 0.3, 0.5);
    top = slab(g('socle'), shape, hx + 2.5, hy + 2.5, rc + 2.5, cx, cy, t1 + band - 0.3, t1 + band + t2, earcut, 0.3, 1.2);
    Tz = t1 + band + t2;
    front = { y: cy - (hy + 2.5), z0: t1 + band, z1: Tz - 1.2 };
  } else if (style === 'rocher') {
    top = rock(g('socle'), hx, hy, cx, cy, 0, Math.max(T, 5), o.seed || 7, earcut);
    Tz = Math.max(T, 5);
    let fy = Infinity; for (const [x, y] of top) if (Math.abs(x - cx) < hx * 0.3) fy = Math.min(fy, y);
    front = { y: fy, z0: Tz * 0.35, z1: Tz - 0.6 };
  } else {
    top = slab(g('socle'), shape, hx, hy, rc, cx, cy, 0, T, earcut);
    Tz = T;
    front = { y: cy - hy, z0: Math.min(0.6, T / 6), z1: T - Math.min(1.2, T / 3) };
  }

  // name: on the top, or on a plaque on the front
  const excl = [];
  if (txt) {
    textSolid(g('nom'), txt.polys, { o: [txt.cx, txt.cy, Tz], ex: [1, 0, 0], ey: [0, 1, 0], n: [0, 0, 1] }, -0.4, o.textRelief, earcut);
    excl.push([txt.cx - txt.w / 2 - 1, txt.cy - txt.h / 2 - 1, txt.cx + txt.w / 2 + 1, txt.cy + txt.h / 2 + 1]);
  }
  if (plaque) {
    const ph = Math.max(4, front.z1 - front.z0 - 0.6);
    const tp = textPolygons(name, Math.min(o.textHeight, ph * 0.62), o.font, contours);
    const pw = Math.min(tp.w + 5, hx * 1.7), k = Math.min(1, (pw - 3) / tp.w);
    // depth so the flat plaque still sinks into a curved front
    const R = shape === 'round' || shape === 'oval' || style === 'rocher' ? Math.max(hx, 1) : Infinity;
    const sag = isFinite(R) ? R - Math.sqrt(Math.max(0, R * R - (pw / 2) ** 2)) : 0;
    const py = front.y - 0.9, pz0 = front.z0 + (front.z1 - front.z0 - ph) / 2;
    box(g('plaque'), cx - pw / 2, py, pz0, cx + pw / 2, front.y + sag + 1, pz0 + ph, earcut);
    const polys = tp.polys.map(p => p.map(r => r.map(([u, v]) => [u * k, v * k])));
    textSolid(g('nom'), polys, { o: [cx, py, pz0 + ph / 2], ex: [1, 0, 0], ey: [0, 0, 1], n: [0, -1, 0] }, -0.4, 0.6, earcut);
  }

  // texture of the standing surface (around the feet, not under the name)
  if (o.texture && o.texture !== 'none') {
    const inset = top.map(([x, y]) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1; return [x - dx / l * 1.5, y - dy / l * 1.5]; });
    texture(g('texture'), o.texture, inset, Tz, excl, (o.seed || 7) * 31 + 1, earcut);
  }
  for (const p of placed) decor(p.kind, p.cx, p.cy, Tz, H, G, o, libs);

  return { pieces: Object.entries(G).map(([group, M]) => ({ group, positions: M.f32() })), size: [2 * hx, 2 * hy], center: [cx, cy], top: Tz };
}

// Podium: one block per Mii. miis: [{ fp, rank, name }] ; heights by rank.
export function podiumHeights(T, H, n) { const k = Math.max(6, 0.12 * H), b = Math.max(T, 0.1 * H); return r => b + Math.max(0, Math.min(n, 3) - r) * k; }
export function buildPodium(o, libs) {
  const { earcut, contours } = libs, G = {}, g = k => G[k] || (G[k] = new Mesh());
  const H = o.H || 100, m = o.margin, hOf = podiumHeights(o.thickness, H, o.miis.length);
  let y0 = Infinity, y1 = -Infinity; for (const { fp } of o.miis) { y0 = Math.min(y0, fp.y0); y1 = Math.max(y1, fp.y1); }
  const hasNames = o.miis.some(q => (q.name || '').trim());
  const nameBand = hasNames ? o.textHeight + 3 : 0;
  y0 -= m + nameBand; y1 += m;
  const blocks = o.miis.map(q => ({ ...q, x0: q.fp.x0 - m, x1: q.fp.x1 + m, w: Math.max(q.fp.x1 - q.fp.x0 + 2 * m, 0.34 * H) }))
    .map(b => { const c = (b.x0 + b.x1) / 2; return { ...b, x0: c - b.w / 2, x1: c + b.w / 2 }; })
    .sort((a, b) => a.x0 - b.x0);
  // butt neighbouring blocks together without gaps or overlaps
  for (let i = 1; i < blocks.length; i++) { const a = blocks[i - 1], b = blocks[i]; if (b.x0 < a.x1 || b.x0 - a.x1 < 8) { const mid = (a.x1 + b.x0) / 2; a.x1 = mid + 0.2; b.x0 = mid - 0.2; } }
  for (const b of blocks) {
    const h = hOf(b.rank), hw = (b.x1 - b.x0) / 2, hd = (y1 - y0) / 2, cx = (b.x0 + b.x1) / 2, cy = (y0 + y1) / 2;
    b.top = h;
    slab(g('socle'), 'rect', hw, hd, Math.min(2.5, hw / 3), cx, cy, 0, h, earcut, 0.5, 1);
    // big rank number on the front
    const nh = Math.min(h * 0.6, hw * 1.1, 26);
    const num = contours ? textPolygons(String(b.rank), nh, o.font, contours) : null;
    if (num) textSolid(g('chiffre'), num.polys, { o: [cx, y0, h * 0.48], ex: [1, 0, 0], ey: [0, 0, 1], n: [0, -1, 0] }, -0.4, 1, earcut);
    const nm = (b.name || '').trim();
    if (nm) {
      const tp = textPolygons(nm, o.textHeight, o.font, contours), k = Math.min(1, (2 * hw - 3) / tp.w);
      textSolid(g('nom'), tp.polys.map(p => p.map(r => r.map(([u, v]) => [u * k, v * k]))), { o: [cx, y0 + m * 0.4 + o.textHeight * 0.6 + 1, h], ex: [1, 0, 0], ey: [0, 1, 0], n: [0, 0, 1] }, -0.4, o.textRelief, earcut);
    }
  }
  let x0 = Infinity, x1 = -Infinity; for (const b of blocks) { x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); }
  return { pieces: Object.entries(G).map(([group, M]) => ({ group, positions: M.f32() })), size: [x1 - x0, y1 - y0], tops: blocks.map(b => [b.rank, b.top]) };
}
