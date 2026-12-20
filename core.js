// Mii GLB -> printable mesh. Keeps original geometry, caps small holes,
// and turns transparent face decals (eyes, brows, mouth, nose line) into raised relief.
// Pure JS. Needs earcut + d3-contour passed in (works in browser and node).

export function buildPrintable(parts, opts, libs) {
  const { earcut, contours } = libs;
  const targetH = opts.heightMM ?? 100;
  const reliefMM = opts.reliefMM ?? 0.6;
  const depthMM = opts.depthMM ?? 0.8;
  const maxEdgeMM = opts.maxEdgeMM ?? 2.5;
  const log = opts.log ?? (() => {});

  const decals = parts.filter(p => p.image && p.uv && hasAlpha(p.image));
  const solids = parts.filter(p => !decals.includes(p));
  if (!solids.length) throw new Error('Aucune pièce solide trouvée dans le fichier.');
  let heads = solids.filter(p => /face|nose|head/i.test(p.name || ''));
  if (!heads.length) heads = solids;

  // scale: model units -> mm
  let minY = Infinity, maxY = -Infinity;
  for (const p of solids) for (let i = 1; i < p.pos.length; i += 3) { minY = Math.min(minY, p.pos[i]); maxY = Math.max(maxY, p.pos[i]); }
  const S = opts.scale ?? (targetH / (maxY - minY));
  const relief = reliefMM / S, depth = depthMM / S, maxEdge = maxEdgeMM / S;

  const out = []; // flat triangle soup in model units
  const labels = []; // group index per triangle
  const groups = [], gIndex = new Map();
  const gid = (key, label, color) => { if (!gIndex.has(key)) { gIndex.set(key, groups.length); groups.push({ key, label, color, tris: 0 }); } return gIndex.get(key); };
  let curG = 0;
  const pushTri = (a, b, c) => { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); labels.push(curG); groups[curG].tris++; };

  // ---------- solids: weld + cap holes, geometry untouched otherwise
  let capped = 0; const smoothHeads = [];
  const smooth = opts.smooth ?? 3, creaseDeg = opts.creaseDeg ?? 55;
  // weld each part and find its holes
  const W_ = solids.map(p => { const w = weld(p.pos, p.idx); return { ...w, loops: boundaryLoops(w.tris).filter(l => l.length >= 3), joined: new Set() }; });
  // parts designed to meet (shirt and trousers at the waist...): when a hole of one part lies exactly
  // on a hole of another, snap the points together and leave both open, so the two surfaces join
  // into one closed shell instead of two caps lying on top of each other
  const eps = (maxY - minY) * 2e-4;
  let joined = 0;
  for (let a = 0; a < W_.length; a++) for (let b = a + 1; b < W_.length; b++) {
    for (const [ia, la] of W_[a].loops.entries()) for (const [ib, lb] of W_[b].loops.entries()) {
      if (W_[a].joined.has(ia) || W_[b].joined.has(ib) || la.length !== lb.length) continue;
      const match = la.map(va => { let best = -1, bd = Infinity; for (const vb of lb) { const d = len(sub(W_[a].verts[va], W_[b].verts[vb])); if (d < bd) { bd = d; best = vb; } } return bd <= eps ? best : -1; });
      if (match.some(m => m < 0) || new Set(match).size !== lb.length) continue;
      la.forEach((va, i) => { W_[a].verts[va] = W_[b].verts[match[i]].slice(); });
      W_[a].joined.add(ia); W_[b].joined.add(ib); joined++;
    }
  }
  // other near-touching points between two parts (hair edge along the head...): a slicer merges points
  // closer than ~0.002 mm, which would glue the two surfaces into non-manifold edges. Move such points
  // of one part 0.04 mm toward its own centre: invisible, but keeps the parts apart.
  const near = 0.03 / S, push = 0.04 / S;
  for (let a = 0; a < W_.length; a++) {
    const ctr = [0, 0, 0]; for (const v of W_[a].verts) for (let k = 0; k < 3; k++) ctr[k] += v[k] / W_[a].verts.length;
    const keep = new Set(); W_[a].loops.forEach((l, i) => { if (W_[a].joined.has(i)) l.forEach(v => keep.add(v)); });
    for (let b = 0; b < W_.length; b++) {
      if (b === a || (b < a)) continue;
      const vb = W_[b].verts;
      W_[a].verts.forEach((va, i) => {
        if (keep.has(i)) return;
        for (const q of vb) if (Math.abs(q[0] - va[0]) < near && Math.abs(q[1] - va[1]) < near && Math.abs(q[2] - va[2]) < near && len(sub(q, va)) < near) {
          const d = norm(sub(ctr, va)); W_[a].verts[i] = add(va, mul(d, push)); break;
        }
      });
    }
  }
  solids.forEach((p, pi) => {
    const { verts, tris, loops, joined: jn } = W_[pi];
    loops.forEach((loop, li) => {
      if (jn.has(li)) return;
      const c = [0, 0, 0];
      for (const v of loop) for (let k = 0; k < 3; k++) c[k] += verts[v][k] / loop.length;
      const ci = verts.push(c) - 1;
      // loop follows boundary edge direction a->b as in existing faces; cap uses b->a
      for (let i = 0; i < loop.length; i++) tris.push([loop[(i + 1) % loop.length], loop[i], ci]);
      capped++;
    });
    let V = verts, Tr = tris;
    for (let l = 0; l < smooth; l++) ({ V, T: Tr } = loopSubdivide(V, Tr, creaseDeg));
    curG = gid(p.groupKey || p.name || 'piece', p.groupLabel || p.name || 'Pièce', p.color || [0.8, 0.8, 0.8]);
    for (const t of Tr) pushTri(V[t[0]], V[t[1]], V[t[2]]);
    if (heads.includes(p)) smoothHeads.push({ V, T: Tr, p });
  });
  log(`${solids.length} pièces ${smooth ? 'lissées (niveau ' + smooth + ')' : 'gardées telles quelles'}, ${capped} trous bouchés, ${joined} jonctions soudées`);

  const featureStart = out.length / 9;
  // head triangles for projection (with vertex normals)
  // coarse head (original) for a fast first hit, smoothed head in a hash grid for the exact hit
  const H = maxY - minY;
  const makeHead = list => {
    const coarse = [];
    for (const h of list) {
      const n = h.idx ? h.idx.length : h.pos.length / 3;
      for (let i = 0; i < n; i += 3) {
        const ids = [0, 1, 2].map(k => h.idx ? h.idx[i + k] : i + k);
        coarse.push({ P: ids.map(j => [h.pos[3 * j], h.pos[3 * j + 1], h.pos[3 * j + 2]]) });
      }
    }
    const fine = [];
    for (const { V, T, p } of smoothHeads) {
      if (!list.includes(p)) continue;
      const VN = V.map(() => [0, 0, 0]);
      for (const t of T) { const n = cross(sub(V[t[1]], V[t[0]]), sub(V[t[2]], V[t[0]])); for (const i of t) { VN[i][0] += n[0]; VN[i][1] += n[1]; VN[i][2] += n[2]; } }
      for (const t of T) { const P = t.map(i => V[i]); fine.push({ P, N: t.map(i => norm(VN[i])), fn: norm(cross(sub(P[1], P[0]), sub(P[2], P[0]))) }); }
    }
    const cell = H * 0.01, grid = new Map();
    const ck = (x, y, z) => x + ',' + y + ',' + z;
    fine.forEach((t, i) => {
      const lo = [0, 1, 2].map(k => Math.floor(Math.min(t.P[0][k], t.P[1][k], t.P[2][k]) / cell));
      const hi = [0, 1, 2].map(k => Math.floor(Math.max(t.P[0][k], t.P[1][k], t.P[2][k]) / cell));
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = ck(x, y, z); let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(i); }
    });
    return { coarse, fine, grid, cell, ck, R: H * 0.03 };
  };
  const headAll = makeHead(heads);
  // the nose outline is drawn on a flat card in front of the nose: lay it on the face around the nose,
  // not on the steep 3D nose itself (where it would stand up like a fin)
  const faceOnly = heads.filter(h => !/nose/i.test(h.name || ''));
  const headFace = faceOnly.length ? makeHead(faceOnly) : headAll;

  // ---------- decals -> relief
  let nFeat = 0; const strokes = [];
  for (const d of decals) {
    // size of one texture pixel on the print, to thicken strokes by opts.growMM
    let uvScale = 0, nS = 0; for (const t of triList(d)) for (let k = 0; k < 3; k++) { const a = t.P[k], b = t.P[(k + 1) % 3], ua = t.U[k], ub = t.U[(k + 1) % 3]; const du = Math.hypot(ua[0] - ub[0], ua[1] - ub[1]); if (du > 1e-6) { uvScale += len(sub(a, b)) / du; nS++; } }
    const pxMM = nS ? uvScale / nS * S / d.image.w : 0.06;
    const growPx = opts.growMM ? Math.max(0, Math.round(opts.growMM / 2 / pxMM)) : 0;
    const { W, H: HH, vals, u0, v0, w, h } = decalField(d, opts.darkThreshold ?? 0.62, growPx);
    const polys = contours().size([W, HH]).thresholds([127.5])(vals)[0].coordinates; // MultiPolygon, pixel coords
    const dTris = triList(d);
    const headTris = /noseline/i.test(d.name || '') ? headFace : headAll;
    // clean every stroke, then jitter and unpinch them all together: two strokes touching at a
    // pixel corner would otherwise share a wall edge (non-manifold once welded)
    const cleaned = polys.map(poly => poly.map(r => cleanRing(spaceRing(smoothRing(r.slice(0, -1).map(([x, y]) => [u0 + x / w, v0 + y / h]), 2), 0.6 / w))).filter(r => r.length >= 3));
    const fixed = unpinch(jitter(cleaned.flat(), 0.02 / w));
    let fi = 0;
    for (const c of cleaned) {
      const rings = fixed.slice(fi, fi + c.length); fi += c.length;
      if (!rings.length) continue;
      if (Math.abs(ringArea(rings[0])) * w * h < 6) continue; // speck
      const flat = [], holes = [];
      for (const r of rings) { if (flat.length) holes.push(flat.length / 2); for (const q of r) flat.push(q[0], q[1]); }
      let uvs = []; for (let i = 0; i < flat.length; i += 2) uvs.push([flat[i], flat[i + 1]]);
      let tri = earcut(flat, holes.length ? holes : null, 2);
      let T = []; for (let i = 0; i < tri.length; i += 3) T.push([tri[i], tri[i + 1], tri[i + 2]]);
      // colour of this face feature = mean texture colour over its area
      const col = featureColor(d, uvs, T);
      const fk = opts.faceKey ? opts.faceKey(col) : { key: 'visage', label: 'Visage', color: col };
      curG = gid(fk.key, fk.label, fk.color);
      // lift, refine (uniform midpoint subdivision keeps mesh conforming)
      let L;
      L = uvs.map(uv => liftUV(uv, dTris, headTris, d));
      for (let lvl = 0; lvl < 8; lvl++) {
        const r = refineInterior(uvs, T, L, maxEdge, uv => liftUV(uv, dTris, headTris, d));
        if (!r) break; ({ uvs, T, L } = r);
      }
      if (L.some(x => !x)) T = T.filter(t => t.every(i => L[i]));
      T = noBowtie(T);
      if (!T.length) continue;
      const top = L.map(x => x && add(x.p, mul(x.n, relief)));
      // skip features too small to print (and that would only leave slivers in the mesh)
      let aSum = 0; for (const t of T) aSum += len(cross(sub(top[t[1]], top[t[0]]), sub(top[t[2]], top[t[0]]))) / 2;
      if (aSum * S * S < (opts.minFeatureMM2 ?? 0.25)) continue;
      { let per = 0; const ec = new Map(); for (const t of T) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a; ec.set(key, (ec.get(key) || 0) + 1); }
        for (const [key, n] of ec) if (n === 1) { const [a, b] = key.split(',').map(Number); per += len(sub(top[a], top[b])); }
        const wmm = per ? 2 * aSum / per * S : 0; strokes.push(wmm); }
      const bot = L.map(x => x && sub(x.p, mul(x.n, depth)));
      // orient the whole feature at once (majority vote) so its top faces outward; flipping triangles
      // one by one would leave a few folded ones with the opposite winding
      let vote = 0;
      for (const t of T) { const nn = cross(sub(top[t[1]], top[t[0]]), sub(top[t[2]], top[t[0]])); vote += dot(nn, add(add(L[t[0]].n, L[t[1]].n), L[t[2]].n)); }
      if (vote < 0) T = T.map(t => [t[0], t[2], t[1]]);
      for (const t of T) { pushTri(top[t[0]], top[t[1]], top[t[2]]); pushTri(bot[t[0]], bot[t[2]], bot[t[1]]); }
      // side walls on boundary edges
      const ec = new Map();
      for (const t of T) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; const key = a < b ? a + ',' + b : b + ',' + a; ec.set(key, (ec.get(key) || 0) + 1); }
      for (const t of T) for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3]; const key = a < b ? a + ',' + b : b + ',' + a;
        if (ec.get(key) !== 1) continue;
        pushTri(top[b], top[a], bot[a]); pushTri(top[b], bot[a], bot[b]);
      }
      nFeat++;
    }
  }
  log(`${nFeat} éléments du visage mis en relief`);

  // ---------- to mm, z-up, on the bed, centred
  const n = out.length;
  const res = new Float32Array(n);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i += 3) {
    const x = out[i] * S, y = -out[i + 2] * S, z = out[i + 1] * S;
    res[i] = x; res[i + 1] = y; res[i + 2] = z;
    lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z);
    hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
  }
  const off = opts.center === false ? [0, 0, 0] : [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  for (let i = 0; i < n; i += 3) { res[i] -= off[0]; res[i + 1] -= off[1]; res[i + 2] -= off[2]; }
  return { positions: res, labels: new Uint16Array(labels), groups, strokes, featureStart, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], features: nFeat, capped };
}

export function toSTL(positions) {
  const nt = positions.length / 9;
  const buf = new ArrayBuffer(84 + nt * 50); const dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let t = 0; t < nt; t++) {
    const p = positions.subarray(t * 9, t * 9 + 9);
    const nn = norm(cross([p[3] - p[0], p[4] - p[1], p[5] - p[2]], [p[6] - p[0], p[7] - p[1], p[8] - p[2]]));
    for (let k = 0; k < 3; k++) dv.setFloat32(o + 4 * k, nn[k] || 0, true);
    o += 12;
    for (let k = 0; k < 9; k++) { dv.setFloat32(o, p[k], true); o += 4; }
    o += 2;
  }
  return buf;
}

// ---------- helpers
// Contour points sit on a half-pixel grid, so many are exactly collinear without being neighbours;
// earcut can then run a diagonal through one of them (T-junction -> crossing walls). A tiny,
// deterministic jitter (about 1/100 pixel) breaks those exact alignments.
function jitter(rings, amp) {
  let k = 0;
  return rings.map(r => r.map(([x, y]) => { k++; const a = Math.sin(k * 12.9898) * 43758.5453, b = Math.sin(k * 78.233) * 12543.1234; return [x + (a - Math.floor(a) - 0.5) * amp, y + (b - Math.floor(b) - 0.5) * amp]; }));
}

// a vertex where two fans of a feature touch (more than 2 boundary edges) would get one wall edge
// used by 4 triangles: drop the triangles around it until every boundary vertex is ordinary
function noBowtie(T) {
  for (let pass = 0; pass < 20; pass++) {
    const ec = new Map();
    for (const t of T) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a; ec.set(key, (ec.get(key) || 0) + 1); }
    const bdeg = new Map();
    for (const [key, n] of ec) if (n === 1) for (const v of key.split(',')) bdeg.set(v, (bdeg.get(v) || 0) + 1);
    const bad = new Set(); for (const [v, n] of bdeg) if (n > 2) bad.add(+v);
    if (!bad.size) return T;
    T = T.filter(t => !t.some(i => bad.has(i)));
  }
  return T;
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


// drop duplicate and collinear points so earcut keeps every ring vertex (keeps walls and caps watertight)
function cleanRing(r) {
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

function hasAlpha(img) { let t = 0; for (let i = 3; i < img.data.length; i += 28) if (img.data[i] < 128) { t++; if (t > 10) return true; } return false; }

function texRGBA(d, u, v) {
  const { w, h, data } = d.image;
  const loc = (t, mode) => { const i = Math.floor(t); let f = t - i; if (mode === 'clamp') f = Math.min(1, Math.max(0, t)); else if (mode === 'mirror' && (i & 1)) f = 1 - f; return f; };
  const x = Math.min(w - 1, Math.floor(loc(u, d.wrapS || 'repeat') * w)), y = Math.min(h - 1, Math.floor(loc(v, d.wrapT || 'repeat') * h));
  const k = 4 * (y * w + x); return [data[k] / 255, data[k + 1] / 255, data[k + 2] / 255, data[k + 3] / 255];
}
// mean colour of opaque pixels inside a triangulated UV polygon (samples on a small grid per triangle)
function featureColor(d, uvs, T) {
  let r = 0, g = 0, b = 0, wsum = 0;
  for (const [i, j, k] of T) {
    const A = uvs[i], B = uvs[j], C = uvs[k];
    const ar = Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2;
    for (const [p, q] of [[1 / 3, 1 / 3], [2 / 3, 1 / 6], [1 / 6, 2 / 3], [1 / 6, 1 / 6]]) {
      const u = A[0] + p * (B[0] - A[0]) + q * (C[0] - A[0]), v = A[1] + p * (B[1] - A[1]) + q * (C[1] - A[1]);
      const c = texRGBA(d, u, v); if (c[3] < 0.5) continue;
      r += c[0] * ar; g += c[1] * ar; b += c[2] * ar; wsum += ar;
    }
  }
  return wsum ? [r / wsum, g / wsum, b / wsum] : [0.1, 0.1, 0.1];
}

// Fast pass for the UI: the colours of the face features, without building geometry.
export function faceFeatureColors(parts, libs, thr = 0.62) {
  const { earcut, contours } = libs, out = [];
  for (const d of parts.filter(p => p.image && p.uv && hasAlpha(p.image))) {
    const { W, H, vals, u0, v0, w, h } = decalField(d, thr);
    const polys = contours().size([W, H]).thresholds([127.5])(vals)[0].coordinates;
    for (const poly of polys) {
      const rings = poly.map(r => cleanRing(r.slice(0, -1).map(([x, y]) => [u0 + x / w, v0 + y / h]))).filter(r => r.length >= 3);
      if (!rings.length || Math.abs(ringArea(rings[0])) * w * h < 6) continue;
      const flat = [], holes = []; for (const r of rings) { if (flat.length) holes.push(flat.length / 2); for (const q of r) flat.push(q[0], q[1]); }
      const uvs = []; for (let i = 0; i < flat.length; i += 2) uvs.push([flat[i], flat[i + 1]]);
      const t = earcut(flat, holes.length ? holes : null, 2), T = []; for (let i = 0; i < t.length; i += 3) T.push([t[i], t[i + 1], t[i + 2]]);
      out.push({ color: featureColor(d, uvs, T), area: Math.abs(ringArea(rings[0])) });
    }
  }
  return out;
}

// Relief field of a decal: opaque AND dark pixels (white of the eyes, teeth stay flat).
// The texture is laid out over every UV tile the mesh uses, honouring repeat / mirrored repeat.
function decalField(d, thr, grow = 0) {
  const { w, h, data } = d.image;
  const base = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = data[4 * i + 3], lum = (0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2]) / 255;
    base[i] = Math.min(a, 255 * Math.min(1, Math.max(0, (thr + 0.08 - lum) / 0.16)));
  }
  if (grow > 0) { // thicken thin strokes: max filter of radius `grow` pixels
    const src = base.slice(), r = grow;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = src[y * w + x];
      for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= w || dx * dx + dy * dy > r * r) continue; const v = src[yy * w + xx]; if (v > m) m = v; } }
      base[y * w + x] = m;
    }
  }
  let mu = [Infinity, Infinity], Mu = [-Infinity, -Infinity];
  for (let i = 0; i < d.uv.length; i += 2) for (let k = 0; k < 2; k++) { mu[k] = Math.min(mu[k], d.uv[i + k]); Mu[k] = Math.max(Mu[k], d.uv[i + k]); }
  const wrap = [d.wrapS || 'repeat', d.wrapT || 'repeat'];
  const r = [0, 1].map(k => wrap[k] === 'clamp' ? [0, 1] : [Math.max(-2, Math.floor(mu[k] + 1e-6)), Math.min(3, Math.ceil(Mu[k] - 1e-6))]);
  const tx = r[0][1] - r[0][0], ty = r[1][1] - r[1][0], W = w * tx, H = h * ty;
  const vals = new Float64Array(W * H);
  for (let y = 0; y < H; y++) {
    const ti = Math.floor(y / h) + r[1][0]; let ly = y % h; if (wrap[1] === 'mirror' && (ti & 1)) ly = h - 1 - ly;
    for (let x = 0; x < W; x++) {
      const tj = Math.floor(x / w) + r[0][0]; let lx = x % w; if (wrap[0] === 'mirror' && (tj & 1)) lx = w - 1 - lx;
      vals[y * W + x] = base[ly * w + lx];
    }
  }
  return { W, H, vals, u0: r[0][0], v0: r[1][0], w, h };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function ringArea(r) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

function weld(pos, idx) {
  const map = new Map(), verts = [], remap = [];
  const nv = pos.length / 3;
  for (let i = 0; i < nv; i++) {
    const key = `${Math.round(pos[3 * i] * 1e5)},${Math.round(pos[3 * i + 1] * 1e5)},${Math.round(pos[3 * i + 2] * 1e5)}`;
    let j = map.get(key);
    if (j === undefined) { j = verts.push([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]) - 1; map.set(key, j); }
    remap[i] = j;
  }
  const tris = [];
  const n = idx ? idx.length : nv;
  for (let i = 0; i < n; i += 3) {
    const t = [0, 1, 2].map(k => remap[idx ? idx[i + k] : i + k]);
    if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(t);
  }
  return { verts, tris };
}

function boundaryLoops(tris) {
  const cnt = new Map();
  for (const t of tris) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; cnt.set(a + ',' + b, 1); }
  const next = new Map();
  for (const t of tris) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; if (!cnt.has(b + ',' + a)) next.set(a, b); }
  const loops = [], seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = []; let v = s;
    while (v !== undefined && !seen.has(v)) { seen.add(v); loop.push(v); v = next.get(v); }
    if (v === s) loops.push(loop);
  }
  return loops;
}

function triList(d) {
  const n = d.idx ? d.idx.length : d.pos.length / 3, L = [];
  for (let i = 0; i < n; i += 3) {
    const ids = [0, 1, 2].map(k => d.idx ? d.idx[i + k] : i + k);
    const U = ids.map(j => [d.uv[2 * j], d.uv[2 * j + 1]]);
    L.push({
      U, P: ids.map(j => [d.pos[3 * j], d.pos[3 * j + 1], d.pos[3 * j + 2]]),
      N: d.nrm ? ids.map(j => [d.nrm[3 * j], d.nrm[3 * j + 1], d.nrm[3 * j + 2]]) : null,
      bb: [Math.min(U[0][0], U[1][0], U[2][0]), Math.min(U[0][1], U[1][1], U[2][1]), Math.max(U[0][0], U[1][0], U[2][0]), Math.max(U[0][1], U[1][1], U[2][1])],
    });
  }
  return L;
}

function bary2(p, a, b, c) {
  const v0 = [b[0] - a[0], b[1] - a[1]], v1 = [c[0] - a[0], c[1] - a[1]], v2 = [p[0] - a[0], p[1] - a[1]];
  const den = v0[0] * v1[1] - v1[0] * v0[1]; if (Math.abs(den) < 1e-14) return null;
  const v = (v2[0] * v1[1] - v1[0] * v2[1]) / den, w = (v0[0] * v2[1] - v2[0] * v0[1]) / den;
  return [1 - v - w, v, w];
}
const interp = (A, b) => [0, 1, 2].map(k => A[0][k] * b[0] + A[1][k] * b[1] + A[2][k] * b[2]);

function liftUV(uv, dTris, headTris) {
  const e = 1e-7;
  for (const t of dTris) {
    if (uv[0] < t.bb[0] - e || uv[0] > t.bb[2] + e || uv[1] < t.bb[1] - e || uv[1] > t.bb[3] + e) continue;
    const b = bary2(uv, ...t.U); if (!b || b[0] < -e || b[1] < -e || b[2] < -e) continue;
    const p = interp(t.P, b);
    const n = norm(t.N ? interp(t.N, b) : cross(sub(t.P[1], t.P[0]), sub(t.P[2], t.P[0])));
    // project onto the head along -n
    const o = add(p, mul(n, 10)), dir = mul(n, -1);
    let c0 = null;
    for (const h of headTris.coarse) { const r = rayTri(o, dir, h.P); if (r && (!c0 || r.t < c0.t)) c0 = r; }
    let best = null;
    if (c0) {
      const { grid, cell, ck, R, fine } = headTris, seen = new Set();
      for (let s = -R; s <= R; s += cell * 0.5) {
        const q = add(o, mul(dir, c0.t + s));
        const cx = Math.floor(q[0] / cell), cy = Math.floor(q[1] / cell), cz = Math.floor(q[2] / cell);
        for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
          const L = grid.get(ck(x, y, z)); if (!L) continue;
          for (const i of L) { if (seen.has(i)) continue; seen.add(i); const r = rayTri(o, dir, fine[i].P); if (r && (!best || r.t < best.t)) best = { ...r, h: fine[i] }; }
        }
      }
    }
    if (!best) return { p, n };
    const hp = add(o, mul(dir, best.t));
    const bb = [1 - best.u - best.v, best.u, best.v];
    let hn = best.h.N ? norm(interp(best.h.N, bb)) : best.h.fn;
    if (dot(hn, n) < 0) hn = mul(hn, -1);
    return { p: hp, n: hn };
  }
  return null;
}

function rayTri(o, d, P) {
  const e1 = sub(P[1], P[0]), e2 = sub(P[2], P[0]), pv = cross(d, e2), det = dot(e1, pv);
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det, tv = sub(o, P[0]), u = dot(tv, pv) * inv; if (u < 0 || u > 1) return null;
  const qv = cross(tv, e1), v = dot(d, qv) * inv; if (v < 0 || u + v > 1) return null;
  const t = dot(e2, qv) * inv; return t > 0 ? { t, u, v } : null;
}

// light Laplacian smoothing of a closed ring (removes the pixel staircase of traced contours)
function smoothRing(r, it) {
  let p = r;
  for (let k = 0; k < it; k++) p = p.map((q, i) => { const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length]; return [q[0] * 0.5 + (a[0] + b[0]) * 0.25, q[1] * 0.5 + (a[1] + b[1]) * 0.25]; });
  return p;
}
// keep points at least `min` apart along the ring (no micro-segments a slicer would collapse)
function spaceRing(r, min) {
  const out = [r[0]];
  for (let i = 1; i < r.length; i++) { const q = out[out.length - 1]; if (Math.hypot(r[i][0] - q[0], r[i][1] - q[1]) >= min) out.push(r[i]); }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < min) out.pop();
  return out;
}
// split interior edges longer than maxEdge (in 3D); boundary edges are never split, so the
// outline keeps its own points and the mesh stays conforming. Returns null when nothing to split.
function refineInterior(uvs, T, L, maxEdge, lift) {
  const key = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  const cnt = new Map();
  for (const t of T) for (let k = 0; k < 3; k++) { const e = key(t[k], t[(k + 1) % 3]); cnt.set(e, (cnt.get(e) || 0) + 1); }
  const mid = new Map(); uvs = uvs.slice(); L = L.slice();
  for (const [e, n] of cnt) {
    if (n !== 2) continue;
    const [a, b] = e.split(',').map(Number);
    if (!L[a] || !L[b] || len(sub(L[a].p, L[b].p)) <= maxEdge) continue;
    const uv = [(uvs[a][0] + uvs[b][0]) / 2, (uvs[a][1] + uvs[b][1]) / 2];
    mid.set(e, uvs.push(uv) - 1); L.push(lift(uv));
  }
  if (!mid.size) return null;
  const d3 = (i, j) => (L[i] && L[j]) ? len(sub(L[i].p, L[j].p)) : 0;
  const NT = [];
  for (const t of T) {
    const m = [0, 1, 2].map(k => mid.get(key(t[k], t[(k + 1) % 3])) ?? -1);
    const s = m.filter(x => x >= 0).length;
    if (s === 0) { NT.push(t); continue; }
    if (s === 3) { const [a, b, c] = t, [ab, bc, ca] = m; NT.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); continue; }
    // rotate so that the first split edge is edge 0 (a-b)
    let r = 0; while (m[r] < 0) r++;
    if (s === 2 && m[(r + 2) % 3] >= 0) r = (r + 2) % 3; // edges r and r+1 split
    const a = t[r], b = t[(r + 1) % 3], c = t[(r + 2) % 3], ab = m[r], bc = m[(r + 1) % 3];
    if (s === 1) { NT.push([a, ab, c], [ab, b, c]); continue; }
    // ab and bc split: corner triangle at b, then the quad a-ab-bc-c by its shorter diagonal
    NT.push([ab, b, bc]);
    if (d3(a, bc) <= d3(ab, c)) NT.push([a, ab, bc], [a, bc, c]); else NT.push([a, ab, c], [ab, bc, c]);
  }
  return { uvs, T: NT, L };
}

function subdivide(uvs, T) {
  uvs = uvs.slice(); const mid = new Map(), NT = [];
  const m = (a, b) => { const k = a < b ? a + ',' + b : b + ',' + a; let i = mid.get(k); if (i === undefined) { i = uvs.push([(uvs[a][0] + uvs[b][0]) / 2, (uvs[a][1] + uvs[b][1]) / 2]) - 1; mid.set(k, i); } return i; };
  for (const [a, b, c] of T) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); NT.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); }
  return { uvs, T: NT };
}

// Loop subdivision with sharp creases (edges whose faces meet at more than creaseDeg stay sharp)
function loopSubdivide(V, T, creaseDeg) {
  const cosT = Math.cos(creaseDeg * Math.PI / 180);
  const FN = T.map(t => norm(cross(sub(V[t[1]], V[t[0]]), sub(V[t[2]], V[t[0]]))));
  const E = new Map(); const ek = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  T.forEach((t, fi) => { for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], key = ek(a, b); let e = E.get(key); if (!e) E.set(key, e = { a, b, f: [], opp: [] }); e.f.push(fi); e.opp.push(t[(k + 2) % 3]); } });
  const nb = V.map(() => new Set()), creaseNb = V.map(() => []);
  const NV = V.slice();
  for (const e of E.values()) {
    nb[e.a].add(e.b); nb[e.b].add(e.a);
    e.crease = e.f.length !== 2 || dot(FN[e.f[0]], FN[e.f[1]]) < cosT;
    if (e.crease) { creaseNb[e.a].push(e.b); creaseNb[e.b].push(e.a); }
    const A = V[e.a], B = V[e.b];
    const p = e.crease ? mul(add(A, B), 0.5) : add(mul(add(A, B), 3 / 8), mul(add(V[e.opp[0]], V[e.opp[1]]), 1 / 8));
    e.mid = NV.push(p) - 1;
  }
  for (let i = 0; i < V.length; i++) {
    const c = creaseNb[i];
    if (c.length > 2) continue;
    if (c.length === 2) { NV[i] = add(mul(V[i], 3 / 4), mul(add(V[c[0]], V[c[1]]), 1 / 8)); continue; }
    const n = nb[i].size; if (n < 3) continue;
    const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
    let s = [0, 0, 0]; for (const j of nb[i]) s = add(s, V[j]);
    NV[i] = add(mul(V[i], 1 - n * beta), mul(s, beta));
  }
  const NT = [];
  for (const [a, b, c] of T) {
    const ab = E.get(ek(a, b)).mid, bc = E.get(ek(b, c)).mid, ca = E.get(ek(c, a)).mid;
    NT.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  }
  return { V: NV, T: NT };
}

// Final clean-up of a triangle soup: drop degenerate triangles and triangles that share no edge
// with any other (stray slivers). Returns { positions, keep } where keep[i] says if triangle i stayed.
export function cleanSoup(positions) {
  const nt = positions.length / 9, map = new Map(), id = new Uint32Array(nt * 3);
  const f32 = new Float32Array(3), u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < nt * 3; i++) {
    f32[0] = positions[3 * i]; f32[1] = positions[3 * i + 1]; f32[2] = positions[3 * i + 2];
    const k = u32[0] + ',' + u32[1] + ',' + u32[2];
    let j = map.get(k); if (j === undefined) { j = map.size; map.set(k, j); } id[i] = j;
  }
  const edges = new Map(), ek = (a, b) => a < b ? a * 4294967296 + b : b * 4294967296 + a;
  const keep = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = id[3 * t], b = id[3 * t + 1], c = id[3 * t + 2];
    if (a === b || b === c || a === c) continue;
    keep[t] = 1;
    for (const e of [ek(a, b), ek(b, c), ek(c, a)]) edges.set(e, (edges.get(e) || 0) + 1);
  }
  // coincident triangles (same three vertices) enclose no volume: drop every copy
  const tk = t => { const v = [id[3 * t], id[3 * t + 1], id[3 * t + 2]].sort((x, y) => x - y); return v[0] + ',' + v[1] + ',' + v[2]; };
  const seen = new Map();
  for (let t = 0; t < nt; t++) if (keep[t]) { const k = tk(t); seen.set(k, (seen.get(k) || 0) + 1); }
  for (let t = 0; t < nt; t++) if (keep[t] && seen.get(tk(t)) > 1) {
    keep[t] = 0;
    const a = id[3 * t], b = id[3 * t + 1], c = id[3 * t + 2];
    for (const e of [ek(a, b), ek(b, c), ek(c, a)]) edges.set(e, edges.get(e) - 1);
  }
  for (let t = 0; t < nt; t++) {
    if (!keep[t]) continue;
    const a = id[3 * t], b = id[3 * t + 1], c = id[3 * t + 2];
    if (edges.get(ek(a, b)) === 1 && edges.get(ek(b, c)) === 1 && edges.get(ek(c, a)) === 1) keep[t] = 0;
  }
  let n = 0; for (let t = 0; t < nt; t++) n += keep[t];
  const out = new Float32Array(n * 9); let k = 0;
  for (let t = 0; t < nt; t++) if (keep[t]) { out.set(positions.subarray(9 * t, 9 * t + 9), k); k += 9; }
  return { positions: out, keep };
}
