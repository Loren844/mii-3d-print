// Export modes that need booleans (Manifold): separate pieces with a neck peg, magnet holes,
// keychain, badge. Works on triangle soups in mm (z up) with one colour id per triangle.

let M = null;
export async function loadManifold(url) {
  if (M) return M;
  const mod = await import(url + 'manifold.js');
  const wasm = await mod.default({ locateFile: f => url + f });
  wasm.setup(); M = wasm; return M;
}

// weld + split into closed components, one Manifold each, then union them
export function toManifold(pos) {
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
    const loc = new Map(), vp = [], tv = new Uint32Array(tris.length * 3);
    tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const g = vid[3 * t + k]; let l = loc.get(g); if (l === undefined) { l = vp.length / 3; vp.push(V[3 * g], V[3 * g + 1], V[3 * g + 2]); loc.set(g, l); } tv[3 * i + k] = l; } });
    try { const m = new Manifold(new Mesh({ numProp: 3, vertProperties: new Float32Array(vp), triVerts: tv })).withPrecision(1e-4); if (!m.isEmpty()) list.push(m); } catch (e) { rejected++; }
  }
  return { solid: list.length ? Manifold.union(list).withPrecision(1e-4) : Manifold.cube([0, 0, 0]), rejected };
}
export function toSoup(m) {
  // booleans leave slivers along the cuts; collapse edges shorter than ~5 µm so slicers that merge
  // close points (~1-2 µm) never see non-manifold edges
  m = m.simplify(0.005);
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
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
  const out = new Float32Array(keep.length * 9);
  keep.forEach((i, j) => { for (let k = 0; k < 3; k++) { const v = tv[i + k] * np; out[9 * j + 3 * k] = vp[v]; out[9 * j + 3 * k + 1] = vp[v + 1]; out[9 * j + 3 * k + 2] = vp[v + 2]; } });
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
    let H = toManifold(head.pos).solid, B = toManifold(body.pos).solid;
    // flat feet: cut the bottom of the feet level with the top of the base (or the floor)
    const fz = o.floors ? o.floors[mi] : o.floorZ;
    if (fz !== undefined) B = B.trimByPlane([0, 0, 1], fz);
    // neck peg: from inside the neck up into the head, along the neck -> head direction
    const { neck, headC, r } = o.necks[mi];
    const dir = [headC[0] - neck[0], headC[1] - neck[1], headC[2] - neck[2]], L = Math.hypot(...dir), u = dir.map(v => v / L);
    const a = neck.map((v, k) => v - u[k] * r * 1.6), b = neck.map((v, k) => v + u[k] * r * 2.4);
    const peg = cyl(a, b, r), hole = cyl(neck.map((v, k) => v - u[k] * r * 2), neck.map((v, k) => v + u[k] * (r * 2.4 + 0.5)), r + 0.2);
    B = B.add(peg);
    H = H.subtract(B).subtract(hole);
    allBody.push(B);
    out.push({ name: o.names[mi] + ' - tête', solid: H, ref: head }, { name: o.names[mi] + ' - corps', solid: B, ref: body });
  }
  if (baseP.length) {
    const refPos = concat(baseP.map(p => p.pos)), refIds = baseP.flatMap(p => p.ids);
    let S = toManifold(refPos).solid;
    if (allBody.length) S = S.subtract(Manifold.union(allBody)); // footprints of the feet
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
  let H = toManifold(head.pos).solid;
  const bb = H.boundingBox(), cx = (bb.min[0] + bb.max[0]) / 2, cy = (bb.min[1] + bb.max[1]) / 2, top = bb.max[2];
  const R = o.ring || 4.5, t = o.tube || 1.3;
  const ring = Manifold.revolve(CrossSection.circle(t, 32).translate([R, 0]), 48).rotate([90, 0, 0]).translate([cx, cy, top + R - t * 1.2]);
  H = H.add(ring);
  return layout([{ name: o.name + ' - porte-clés', solid: H, ref: head }], 8);
}
export function badge(head, o) {
  const { Manifold } = M;
  let H = toManifold(head.pos).solid;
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
    const pos = toSoup(moved);
    const refPos = new Float32Array(ob.ref.pos.length);
    for (let i = 0; i < refPos.length; i += 3) { refPos[i] = ob.ref.pos[i] + dx; refPos[i + 1] = ob.ref.pos[i + 1] + dy; refPos[i + 2] = ob.ref.pos[i + 2] + dz; }
    res.push({ name: ob.name, pos, ids: recolor(pos, refPos, ob.ref.ids) });
    x += bb.max[0] - bb.min[0] + gap;
  }
  return res;
}
