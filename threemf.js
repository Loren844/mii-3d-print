// Painted multi-colour 3MF: one object, one mesh, each triangle painted with a filament.
// Bambu Studio / OrcaSlicer read `paint_color`, PrusaSlicer reads `slic3rpe:mmu_segmentation`.
// Encoding of a whole (unsplit) triangle: filament 1 -> "4", 2 -> "8", n >= 3 -> hex(n - 3) + "C".

export function paintCode(n) {
  if (n <= 1) return '4';
  if (n === 2) return '8';
  if (n <= 17) return (n - 3).toString(16).toUpperCase() + 'C';
  return (n - 18).toString(16).toUpperCase() + 'FC';
}

const esc = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

// positions: Float32Array (9 floats per triangle, mm); filament: Uint8Array (1-based, per triangle)
// objects: [{ name, positions, filament }] -> several objects in one file (separate pieces)
export function build3MF(positions, filament, meta, zipSync, strToU8) {
  const objs = Array.isArray(positions) ? positions : [{ name: meta?.name || 'Mii', positions, filament }];
  return build3MFObjects(objs, meta || {}, zipSync, strToU8);
}
function meshXML(positions, filament) {
  const nt = positions.length / 9;
  // weld identical vertices so every closed part stays closed in the slicer
  const map = new Map(), verts = [], idx = new Uint32Array(nt * 3);
  const f32 = new Float32Array(3), u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < nt * 3; i++) {
    f32[0] = positions[3 * i]; f32[1] = positions[3 * i + 1]; f32[2] = positions[3 * i + 2];
    const key = u32[0] + ',' + u32[1] + ',' + u32[2];
    let j = map.get(key);
    if (j === undefined) { j = verts.length / 3; verts.push(f32[0], f32[1], f32[2]); map.set(key, j); }
    idx[i] = j;
  }
  const parts = [];
  parts.push(`<mesh>\n<vertices>\n`);
  const r = v => +v.toFixed(4);
  let buf = [];
  for (let j = 0; j < verts.length; j += 3) {
    buf.push(`<vertex x="${r(verts[j])}" y="${r(verts[j + 1])}" z="${r(verts[j + 2])}"/>\n`);
    if (buf.length > 20000) { parts.push(buf.join('')); buf = []; }
  }
  parts.push(buf.join('')); buf = [];
  parts.push(`</vertices>\n<triangles>\n`);
  for (let t = 0; t < nt; t++) {
    const a = idx[3 * t], b = idx[3 * t + 1], c = idx[3 * t + 2];
    if (a === b || b === c || a === c) continue; // degenerate after welding
    const code = paintCode(filament[t] || 1);
    buf.push(`<triangle v1="${a}" v2="${b}" v3="${c}" paint_color="${code}" slic3rpe:mmu_segmentation="${code}"/>\n`);
    if (buf.length > 20000) { parts.push(buf.join('')); buf = []; }
  }
  parts.push(buf.join(''));
  parts.push(`</triangles>\n</mesh>\n`);
  return parts.join('');
}
function build3MFObjects(objs, { name = 'Mii', description = '' }, zipSync, strToU8) {
  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="fr-FR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n`);
  parts.push(`<metadata name="Title">${esc(name)}</metadata>\n<metadata name="Application">Mii vers impression 3D</metadata>\n`);
  if (description) parts.push(`<metadata name="Description">${esc(description)}</metadata>\n`);
  parts.push(`<resources>\n`);
  objs.forEach((o, i) => { parts.push(`<object id="${i + 1}" type="model" name="${esc(o.name)}">\n`); parts.push(meshXML(o.positions, o.filament)); parts.push(`</object>\n`); });
  parts.push(`</resources>\n<build>\n`);
  objs.forEach((o, i) => parts.push(`<item objectid="${i + 1}"/>\n`));
  parts.push(`</build>\n</model>\n`);
  const model = strToU8(parts.join(''));
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n`),
    '3D/3dmodel.model': model,
  };
  return zipSync(files, { level: 6 });
}
