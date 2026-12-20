// Posing a Mii glTF skeleton.
// Pose data: per bone, a world-space rotation R relative to the T-pose (bind pose).
// target world rotation = Extra(bone subtree) * R * bindWorld(bone)

export function makePoser(THREE, root) {
  root.updateMatrixWorld(true);
  let sk = null;
  root.traverse(o => { if (o.isSkinnedMesh && !sk) sk = o.skeleton; });
  if (!sk) return null;
  const bones = new Map(sk.bones.map(b => [b.name, b]));
  const rest = new Map(sk.bones.map(b => [b, b.quaternion.clone()]));
  const bindW = new Map(), bindP = new Map();
  sk.bones.forEach((b, i) => {
    const M = new THREE.Matrix4().copy(sk.boneInverses[i]).invert();
    const q = new THREE.Quaternion(), p = new THREE.Vector3(); M.decompose(p, q, new THREE.Vector3());
    bindW.set(b.name, q); bindP.set(b.name, p);
  });
  const subtree = name => { const out = new Set(); const b = bones.get(name); if (b) b.traverse(o => { if (o.isBone) out.add(o.name); }); return out; };
  const D = Math.PI / 180;
  const E = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x * D, y * D, z * D, 'YXZ'));
  // manual controls -> [bone whose subtree turns, world rotation]
  // world axes of the model: x = Mii's left, y = up, z = front
  const controls = m => [
    ['head', E(m.headPitch || 0, m.headYaw || 0, m.headRoll || 0)],
    ['arm_l1', E(m.armLFwd ? -m.armLFwd : 0, 0, m.armLRaise || 0)],
    ['arm_r1', E(m.armRFwd ? -m.armRFwd : 0, 0, -(m.armRRaise || 0))],
    ['foot_l1', E(m.legLFwd ? -m.legLFwd : 0, 0, m.legLOut || 0)],
    ['foot_r1', E(m.legRFwd ? -m.legRFwd : 0, 0, -(m.legROut || 0))],
    ['chest', E(m.bodyBend || 0, m.bodyTurn || 0, 0)],
  ];

  function apply(pose, manual = {}, headQuat = null) {
    for (const [b, q] of rest) b.quaternion.copy(q);
    root.updateMatrixWorld(true);
    // base world targets
    const target = new Map();
    for (const [name, b] of bones) {
      if (pose && pose.R[name] && bindW.has(name)) {
        const r = pose.R[name];
        target.set(name, new THREE.Quaternion(r[0], r[1], r[2], r[3]).multiply(bindW.get(name)));
      } else target.set(name, b.getWorldQuaternion(new THREE.Quaternion()));
    }
    // extra rotations, parents first so children inherit
    const extras = controls(manual);
    if (headQuat) extras.unshift(['head', new THREE.Quaternion(...headQuat)]);
    for (const [name, q] of extras) {
      if (!bones.has(name) || (q.x === 0 && q.y === 0 && q.z === 0)) continue;
      for (const n of subtree(name)) target.set(n, q.clone().multiply(target.get(n)));
    }
    // elbows: bend forward about the upper arm's own left-right axis
    for (const [up, low, wr, deg] of [['arm_l1', 'arm_l2', 'wrist_l', manual.elbowL], ['arm_r1', 'arm_r2', 'wrist_r', manual.elbowR]]) {
      if (!deg || !bones.has(low) || !bindW.has(up) || !bindP.has(wr)) continue;
      // in the T-pose the elbow hinge is vertical; carry it along with the upper arm
      const delta = target.get(up).clone().multiply(bindW.get(up).clone().invert());
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(delta).normalize();
      const fore = bindP.get(wr).clone().sub(bindP.get(low)).applyQuaternion(delta);
      const sign = Math.sign(new THREE.Vector3().crossVectors(axis, fore).z) || 1; // bend toward the front (+z)
      const q = new THREE.Quaternion().setFromAxisAngle(axis, sign * deg * D);
      for (const n of subtree(low)) target.set(n, q.clone().multiply(target.get(n)));
    }
    const visit = o => {
      if (o.isBone && target.has(o.name)) {
        const pw = o.parent.getWorldQuaternion(new THREE.Quaternion());
        o.quaternion.copy(pw.invert().multiply(target.get(o.name)));
        o.updateMatrixWorld(true);
      }
      for (const c of o.children) visit(c);
    };
    visit(root);
    root.updateMatrixWorld(true);
  }
  return { apply, bones };
}
