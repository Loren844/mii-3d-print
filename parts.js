// Export modes that need booleans (Manifold): separate pieces with a neck peg, magnet holes,
// keychain, badge. Works on triangle soups in mm (z up) with one colour id per triangle.

let M = null;
export async function loadManifold(url) {
  if (M) return M;
  const mod = await import(url + 'manifold.js');
  const wasm = await mod.default({ locateFile: f => url + f });
  wasm.setup(); M = wasm; return M;
}

// colours travel through the booleans as Manifold faceIDs: one number per colour name
const LAB = [], LABI = new Map(); let SOUP_ID = -1;
const labOf = s => { let i = LABI.get(s); if (i === undefined) { i = LAB.length; LAB.push(s); LABI.set(s, i); } return i; };
// weld + split into closed components, one Manifold each, then union them
export function toManifold(pos, ids) {
  const { Manifold, Mesh } = M, nt = pos.length / 9;
  const map = new Map(), vid = new Uint32Array(nt * 3), V = [];
  const f = new Float32Array(3), u = new Uint32Array(f.buffer);
  for (let i = 0; i < nt * 3; i++) {
    f[0] = pos[3 * i]; f[1] = pos[3 * i + 1]; f[2] = pos[3 * i + 2];
    const k = u[0] + ',' + u[1] + ',' + u[2];
    let j = map.get(k); if (j === undefined) { j = V.length / 3; V.push(f[0], f[1], f[2]); map.set(k, j); } vid[i] = j;
  }
  const parent = new Int32Array(V.length / 3).map((_, i) => i);
  const find = x => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let t = 0; t < nt; t++) { const a = find(vid[3 * t]), b = find(vid[3 * t + 1]), c = find(vid[3 * t + 2]); parent[a] = b; parent[find(c)] = find(b); }
  const comps = new Map();
  for (let t = 0; t < nt; t++) { const r = find(vid[3 * t]); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(t); }
  const list = []; let rejected = 0;
  for (const tris of comps.values()) {
    const loc = new Map(), vp = [], tvl = [], fl = [];
    tris.forEach(t => { if (ids) fl.push(labOf(ids[t])); for (let k = 0; k < 3; k++) { const g = vid[3 * t + k]; let l = loc.get(g); if (l === undefined) { l = vp.length / 3; vp.push(V[3 * g], V[3 * g + 1], V[3 * g + 2]); loc.set(g, l); } tvl.push(l); } });
    capHoles(vp, tvl, fl);
    const tv = new Uint32Array(tvl), fid = ids ? new Uint32Array(fl) : null;
    try {
      const mesh = { numProp: 3, vertProperties: new Float32Array(vp), triVerts: tv };
      if (fid) { if (SOUP_ID < 0) SOUP_ID = Manifold.reserveIDs(1); mesh.faceID = fid; mesh.runIndex = new Uint32Array([0, tv.length]); mesh.runOriginalID = new Uint32Array([SOUP_ID]); }
      const m = new Manifold(new Mesh(mesh)).withPrecision(1e-4);
      if (!m.isEmpty()) list.push(m);
    } catch (e) { rejected++; }
  }
  return { solid: list.length ? Manifold.union(list).withPrecision(1e-4) : Manifold.union([]), rejected };
}
// a piece cut out of a welded whole (head welded to the body at the neck...) is open: close each
// boundary loop with a fan around its centre, coloured like the triangle next to it
function capHoles(vp, tv, fl) {
  const cnt = new Map(), next = new Map(), side = new Map();
  for (let t = 0; t < tv.length / 3; t++) for (let k = 0; k < 3; k++) { const a = tv[3 * t + k], b = tv[3 * t + (k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a; cnt.set(key, (cnt.get(key) || 0) + 1); }
  for (let t = 0; t < tv.length / 3; t++) for (let k = 0; k < 3; k++) { const a = tv[3 * t + k], b = tv[3 * t + (k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a; if (cnt.get(key) === 1) { if (next.has(b)) return; next.set(b, a); side.set(b, t); } }
  const seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = []; let v = s;
    while (!seen.has(v)) { seen.add(v); loop.push(v); v = next.get(v); if (v === undefined) return; }
    if (v !== s || loop.length < 3) continue;
    let c = [0, 0, 0]; for (const q of loop) for (let k = 0; k < 3; k++) c[k] += vp[3 * q + k] / loop.length;
    const ci = vp.length / 3; vp.push(...c);
    for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length]; tv.push(a, b, ci); if (fl.length) fl.push(fl[side.get(a)]); }
  }
}
export function toSoup(m, fallback = 'socle') {
  // booleans leave slivers along the cuts; collapse edges shorter than ~5 µm so slicers that merge
  // close points (~1-2 µm) never see non-manifold edges
  m = m.simplify(0.005);
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts, nt = tv.length / 3;
  // colour of each triangle: its tracked colour when it comes from a coloured soup
  const col = new Int32Array(nt).fill(-1);
  const ri = mesh.runIndex, ro = mesh.runOriginalID, fid = mesh.faceID;
  if (fid && fid.length === nt) for (let r = 0; r < ro.length; r++) if (ro[r] === SOUP_ID) for (let t = ri[r] / 3; t < ri[r + 1] / 3; t++) col[t] = fid[t];
  // faces made by cuts (neck hole, cut planes, rings, magnet holes): colour of the nearest coloured
  // neighbour across edges
  const edge = new Map(), nb = Array.from({ length: nt }, () => []);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = tv[3 * t + k], b = tv[3 * t + (k + 1) % 3], key = a < b ? a * 4294967296 + b : b * 4294967296 + a; const o = edge.get(key); if (o === undefined) edge.set(key, t); else { nb[t].push(o); nb[o].push(t); } }
  let front = []; for (let t = 0; t < nt; t++) if (col[t] >= 0) front.push(t);
  while (front.length) { const next = []; for (const t of front) for (const q of nb[t]) if (col[q] < 0) { col[q] = col[t]; next.push(q); } front = next; }
  // shells facing inward are sealed empty pockets (leftovers of the Mii's inner shells): fill them
  const nv = vp.length / np, par = new Int32Array(nv).map((_, i) => i);
  const find = x => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  for (let i = 0; i < tv.length; i += 3) { const a = find(tv[i]), b = find(tv[i + 1]), c = find(tv[i + 2]); par[b] = a; par[find(c)] = a; }
  const vol = new Map();
  for (let i = 0; i < tv.length; i += 3) {
    const [a, b, c] = [tv[i] * np, tv[i + 1] * np, tv[i + 2] * np];
    const v = (vp[a] * (vp[b + 1] * vp[c + 2] - vp[b + 2] * vp[c + 1]) - vp[a + 1] * (vp[b] * vp[c + 2] - vp[b + 2] * vp[c]) + vp[a + 2] * (vp[b] * vp[c + 1] - vp[b + 1] * vp[c])) / 6;
    const r = find(tv[i]); vol.set(r, (vol.get(r) || 0) + v);
  }
  const keep = []; for (let i = 0; i < tv.length; i += 3) if (vol.get(find(tv[i])) > 0) keep.push(i);
  const out = new Float32Array(keep.length * 9), ids = new Array(keep.length);
  keep.forEach((i, j) => { ids[j] = col[i / 3] >= 0 ? LAB[col[i / 3]] : fallback; for (let k = 0; k < 3; k++) { const v = tv[i + k] * np; out[9 * j + 3 * k] = vp[v]; out[9 * j + 3 * k + 1] = vp[v + 1]; out[9 * j + 3 * k + 2] = vp[v + 2]; } });
  out.ids = ids;
  return out;
}
// colour of each new triangle = colour of the nearest original triangle (cuts take their surroundings' colour)
export function recolor(soup, refPos, refIds) {
  const nt = refPos.length / 9, cell = 1.5, grid = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
  const C = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) C[3 * t + k] = (refPos[9 * t + k] + refPos[9 * t + 3 + k] + refPos[9 * t + 6 + k]) / 3;
    const g = key(Math.floor(C[3 * t] / cell), Math.floor(C[3 * t + 1] / cell), Math.floor(C[3 * t + 2] / cell));
    let l = grid.get(g); if (!l) grid.set(g, l = []); l.push(t);
  }
  const n = soup.length / 9, ids = new Array(n);
  for (let t = 0; t < n; t++) {
    const p = [0, 1, 2].map(k => (soup[9 * t + k] + soup[9 * t + 3 + k] + soup[9 * t + 6 + k]) / 3);
    const c = p.map(v => Math.floor(v / cell));
    let best = -1, bd = Infinity;
    for (let r = 1; r <= 6 && best < 0; r++) {
      for (let x = c[0] - r; x <= c[0] + r; x++) for (let y = c[1] - r; y <= c[1] + r; y++) for (let z = c[2] - r; z <= c[2] + r; z++) {
        const l = grid.get(key(x, y, z)); if (!l) continue;
        for (const q of l) { const d = (C[3 * q] - p[0]) ** 2 + (C[3 * q + 1] - p[1]) ** 2 + (C[3 * q + 2] - p[2]) ** 2; if (d < bd) { bd = d; best = q; } }
      }
    }
    ids[t] = best >= 0 ? refIds[best] : refIds[0];
  }
  return ids;
}
const cyl = (a, b, r) => { // cylinder from point a to point b
  const { Manifold } = M, d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
  if (!(L > 1e-6) || !(r > 0)) return Manifold.union([]);
  const c = Manifold.cylinder(L, r, r, 40);
  const ax = Math.atan2(Math.hypot(d[0], d[1]), d[2]) * 180 / Math.PI, az = Math.atan2(d[1], d[0]) * 180 / Math.PI;
  return c.rotate([0, ax, 0]).rotate([0, 0, az]).translate(a);
};

// ------------------------------------------------------------------------------------------
// pieces: [{ pos, ids, kind: 'head'|'body'|'base'|'deco', mii }] in mm, scene frame.
// returns objects [{ name, pos, ids }] laid out side by side, each resting on z = 0.
export function separatePieces(pieces, o) {
  const { Manifold } = M;
  const byMii = new Map();
  for (const p of pieces) { if (p.mii === undefined) continue; if (!byMii.has(p.mii)) byMii.set(p.mii, {}); byMii.get(p.mii)[p.kind] = p; }
  const out = [];
  const baseP = pieces.filter(p => p.kind === 'base');
  let baseSolid = null;
  const allBody = [];
  for (const [mi, { head, body }] of byMii) {
    if (!head || !body) continue;
    let H = toManifold(head.pos, head.ids).solid, B = toManifold(body.pos, body.ids).solid;
    if (H.isEmpty() || B.isEmpty()) { // nothing to separate: keep the Mii in one piece
      const W = H.add(B); out.push({ name: o.names[mi], solid: W, ref: head.ids.length ? head : body }); allBody.push(W); continue;
    }
    // flat feet: cut the bottom of the feet level with the top of the base (or the floor)
    const fz = o.floors ? o.floors[mi] : o.floorZ;
    if (fz !== undefined) B = B.trimByPlane([0, 0, 1], fz);
    // neck peg: from inside the neck up into the head, along the neck -> head direction
    const { neck, headC, r } = o.necks[mi];
    const dir = [headC[0] - neck[0], headC[1] - neck[1], headC[2] - neck[2]], L = Math.hypot(...dir);
    if (!(L > 0.5) || ![...neck, ...headC].every(Number.isFinite)) { // no usable neck: no peg
      H = H.subtract(B.asOriginal()); allBody.push(B);
      out.push({ name: o.names[mi] + ' - tête', solid: H, ref: head }, { name: o.names[mi] + ' - corps', solid: B, ref: body }); continue;
    }
    const u = dir.map(v => v / L);
    const a = neck.map((v, k) => v - u[k] * r * 1.6), b = neck.map((v, k) => v + u[k] * r * 2.4);
    const peg = cyl(a, b, r), hole = cyl(neck.map((v, k) => v - u[k] * r * 2), neck.map((v, k) => v + u[k] * (r * 2.4 + 0.5)), r + 0.2);
    B = B.add(peg);
    H = H.subtract(B.asOriginal()).subtract(hole); // cut faces: untracked, so they take the head's colours
    allBody.push(B);
    out.push({ name: o.names[mi] + ' - tête', solid: H, ref: head }, { name: o.names[mi] + ' - corps', solid: B, ref: body });
  }
  if (baseP.length) {
    const refPos = concat(baseP.map(p => p.pos)), refIds = baseP.flatMap(p => p.ids);
    let S = toManifold(refPos, refIds).solid;
    if (allBody.length) S = S.subtract(Manifold.union(allBody).asOriginal()); // footprints of the feet
    if (o.magnets) S = magnetHoles(S, o.magnets);
    baseSolid = S;
    out.push({ name: 'Socle', solid: S, ref: { pos: refPos, ids: refIds } });
  }
  return layout(out, o.gap || 8);
}
export function magnetHoles(S, mg) {
  const { Manifold } = M;
  const holes = mg.at.map(([x, y]) => Manifold.cylinder(mg.h + 0.3, mg.d / 2 + 0.15, mg.d / 2 + 0.15, 48).translate([x, y, mg.z0 - 0.01]));
  return holes.length ? S.subtract(Manifold.union(holes)) : S;
}
export function keychain(head, o) {
  const { Manifold, CrossSection } = M;
  let H = toManifold(head.pos, head.ids).solid;
  const bb = H.boundingBox(), cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2, top = bb.max[2];
  const R = o.ring || 4.5, t = o.tube || 1.3;
  const ring = Manifold.revolve(CrossSection.circle(t, 32).translate([R, 0]), 48).rotate([90, 0, 0]).translate([cx, cy, top + R - t * 1.2]);
  H = H.add(ring);
  return layout([{ name: o.name + ' - porte-clés', solid: H, ref: head }], 8);
}
export function badge(head, o) {
  const { Manifold } = M;
  let H = toManifold(head.pos, head.ids).solid;
  const bb = H.boundingBox(), cy = (bb.min[1] + bb.max[1]) / 2 + (bb.max[1] - bb.min[1]) * 0.08;
  H = H.trimByPlane([0, -1, 0], -cy); // keep the front, flat back at y = cy
  if (o.magnet) {
    const cx = (bb.min[0] + bb.max[0]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
    const h = Manifold.cylinder(o.magnet.h + 0.3, o.magnet.d / 2 + 0.15, o.magnet.d / 2 + 0.15, 48).rotate([90, 0, 0]).translate([cx, cy + 0.01, cz]);
    H = H.subtract(h);
  }
  H = H.rotate([-90, 0, 0]); // flat back on the bed
  const ref = { pos: rotX(head.pos, -90), ids: head.ids };
  return layout([{ name: o.name + ' - badge', solid: H, ref }], 8);
}
function rotX(pos, deg) { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = new Float32Array(pos.length); for (let i = 0; i < pos.length; i += 3) { o[i] = pos[i]; o[i + 1] = pos[i + 1] * c - pos[i + 2] * s; o[i + 2] = pos[i + 1] * s + pos[i + 2] * c; } return o; }
function concat(list) { let n = 0; for (const a of list) n += a.length; const o = new Float32Array(n); let k = 0; for (const a of list) { o.set(a, k); k += a.length; } return o; }
// place objects side by side along x, each on z = 0; recolour from their reference soup
function layout(objs, gap) {
  let x = 0; const res = [];
  for (const ob of objs) {
    if (ob.solid.isEmpty()) continue;
    const bb = ob.solid.boundingBox();
    const dx = x - bb.min[0], dy = -(bb.min[1] + bb.max[1]) / 2, dz = -bb.min[2];
    const moved = ob.solid.translate([dx, dy, dz]);
    const pos = toSoup(moved, ob.ref.ids[0]);
    res.push({ name: ob.name, pos, ids: pos.ids });
    x += bb.max[0] - bb.min[0] + gap;
  }
  return res;
}

// ------------------------------------------------------------------------------------------
// 2D keychain of the whole Mii (or the whole group): the scene seen from the front, as flat
// colour areas on a plate with a border and a ring.
// items: [{ pos, ids }] in mm (z up, front of the Miis towards -y)
// returns objects [{ name, pos, ids }] (one object, flat on z = 0)
export function rasterFront(items, scale, px) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const it of items) for (let i = 0; i < it.pos.length; i += 3) { const x = it.pos[i], z = it.pos[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  const W = Math.ceil((x1 - x0) * scale / px) + 3, H = Math.ceil((z1 - z0) * scale / px) + 3;
  const depth = new Float32Array(W * H).fill(Infinity), lab = new Int16Array(W * H).fill(-1), names = [], ni = new Map();
  for (const it of items) {
    const P = it.pos, nt = P.length / 9;
    for (let t = 0; t < nt; t++) {
      const id = it.ids[t]; let li = ni.get(id); if (li === undefined) { li = names.length; names.push(id); ni.set(id, li); }
      const X = [0, 1, 2].map(k => (P[9 * t + 3 * k] - x0) * scale / px + 1), Y = [0, 1, 2].map(k => (z1 - P[9 * t + 3 * k + 2]) * scale / px + 1), D = [0, 1, 2].map(k => P[9 * t + 3 * k + 1]);
      const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]); if (Math.abs(area) < 1e-12) continue;
      const xa = Math.max(0, Math.floor(Math.min(...X))), xb = Math.min(W - 1, Math.ceil(Math.max(...X))), ya = Math.max(0, Math.floor(Math.min(...Y))), yb = Math.min(H - 1, Math.ceil(Math.max(...Y)));
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const cx = x + 0.5, cy = y + 0.5;
        const w0 = ((X[1] - cx) * (Y[2] - cy) - (X[2] - cx) * (Y[1] - cy)) / area, w1 = ((X[2] - cx) * (Y[0] - cy) - (X[0] - cx) * (Y[2] - cy)) / area, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const d = w0 * D[0] + w1 * D[1] + w2 * D[2], k = y * W + x;
        if (d < depth[k]) { depth[k] = d; lab[k] = li; }
      }
    }
  }
  return { W, H, lab, names, x0, z1 };
}
const sArea = q => { let a = 0; for (let i = 0; i < q.length; i++) { const u = q[i], v = q[(i + 1) % q.length]; a += u[0] * v[1] - v[0] * u[1]; } return a / 2; };
const tagged = (m, label) => { // re-make a primitive with a tracked colour
  const { Manifold, Mesh } = M, g = m.getMesh(), nt = g.triVerts.length / 3;
  if (SOUP_ID < 0) SOUP_ID = Manifold.reserveIDs(1);
  return new Manifold(new Mesh({ numProp: 3, vertProperties: g.vertProperties.slice(0, g.vertProperties.length).filter((_, i) => i % g.numProp < 3), triVerts: g.triVerts, faceID: new Uint32Array(nt).fill(labOf(label)), runIndex: new Uint32Array([0, nt * 3]), runOriginalID: new Uint32Array([SOUP_ID]) })).withPrecision(1e-4);
};
export function flatKeychain(items, o, contours) {
  const { Manifold, CrossSection } = M;
  let z0 = Infinity, z1 = -Infinity; for (const it of items) for (let i = 2; i < it.pos.length; i += 3) { if (it.pos[i] < z0) z0 = it.pos[i]; if (it.pos[i] > z1) z1 = it.pos[i]; }
  const s = (o.height || 60) / (z1 - z0), px = o.px || 0.08;
  const { W, H, lab, names } = rasterFront(items, s, px);
  const T0 = o.plate ?? 2.2, raise = o.raise ?? 0.8, face = o.face ?? 0.4, border = o.border ?? 1.6, R = o.ringR ?? 4, r = o.ringr ?? 2;
  // one 2D shape per colour (pixel outlines, mm, y up), lightly simplified
  const toMM = ([x, y]) => [x * px, (H - y) * px];
  const regions = [];
  for (let li = 0; li < names.length; li++) {
    const v = new Float64Array(W * H); let any = 0; for (let k = 0; k < W * H; k++) if (lab[k] === li) { v[k] = 1; any++; }
    if (any < 4) continue;
    const polys = contours().size([W, H]).thresholds([0.5])(v)[0].coordinates;
    const rings = [];
    for (const p of polys) p.forEach((ring, j) => { const q = ring.slice(0, -1).map(toMM); if ((sArea(q) > 0) !== (j === 0)) q.reverse(); rings.push(q); });
    // pulled in by 5 µm: two colours touching only at a pixel corner would share a point (non-manifold)
    const full = new CrossSection(rings).simplify(0.01), cs = full.offset(-0.005, 'Miter');
    if (!cs.isEmpty()) regions.push({ id: names[li], cs, full });
  }
  let sil = CrossSection.union(regions.map(g => g.full));
  // several Miis standing apart: join them with a ground strip under the feet
  if (sil.decompose().length > 1) {
    let fb = Infinity, xa = Infinity, xb = -Infinity;
    for (let y = H - 1; y >= 0 && fb === Infinity; y--) for (let x = 0; x < W; x++) if (lab[y * W + x] >= 0) fb = (H - y - 1) * px;
    const bb = sil.bounds(); xa = bb.min[0]; xb = bb.max[0];
    sil = sil.add(CrossSection.square([xb - xa, 2.5]).translate([xa, fb - 1.2]));
    if (sil.decompose().length > 1) sil = sil.hull(); // feet at different heights (podium): one plate
  }
  let outline = sil.offset(border, 'Round', 2, 48).simplify(0.01);
  // ring above the highest point of the figure
  let top = -1, sx = 0, n = 0;
  for (let y = 0; y < H && top < 0; y++) for (let x = 0; x < W; x++) if (lab[y * W + x] >= 0) { top = y; }
  for (let x = 0; x < W; x++) if (lab[top * W + x] >= 0) { sx += x; n++; }
  const c = [(sx / n + 0.5) * px, (H - top) * px + border + r + 0.6];
  const hole = CrossSection.circle(r, 48).translate(c);
  outline = outline.add(CrossSection.circle(R, 64).translate(c)).subtract(hole);
  const parts = [tagged(outline.extrude(T0), o.plateId || 'fond')];
  for (const g of regions) {
    const h = 0.3 + raise + (g.id.startsWith('face') ? face : 0);
    const cs = g.cs.subtract(hole); if (cs.isEmpty()) continue;
    parts.push(tagged(cs.extrude(h).translate([0, 0, T0 - 0.3]), g.id));
  }
  const solid = Manifold.union(parts);
  return layout([{ name: o.name + ' - porte-clés 2D', solid, ref: { ids: [o.plateId || 'fond'] } }], 8);
}
