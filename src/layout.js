import * as THREE from 'three';

export const HEIGHT = 3.17;
export const OVAL = { x: 5.1, z: 4.65 };
export const CORE = { x: 2.82, z: 2.37 };
export const BAYS = [0.60, 2.17, 3.74, 5.31];
export const LAP = Math.PI;
const TURN = Math.PI * 2;
const railInset = 0.98;
const ellipse = new THREE.EllipseCurve(0, 0, OVAL.x, OVAL.z);
ellipse.arcLengthDivisions = 720;

// A catalogue circuit occupies half the oval. The two sides are congruent,
// so a work can return behind the visitor before its next approach.
export function hangInOrder(ordered) {
  const length = ellipse.getLength();
  const panelGap = 0.075;
  const panelJoints = ordered.filter((w, i) => w.panel && ordered[(i + 1) % ordered.length].panel).length;
  const remaining = length / 2 - ordered.reduce((sum, w) => sum + w.width, 0) - panelGap * panelJoints;
  const galleryGap = remaining / (ordered.length - panelJoints);
  let distance = 0;
  return ordered.map((work, index) => {
    const next = ordered[(index + 1) % ordered.length];
    const angle = TURN * ellipse.getUtoTmapping(distance / length);
    distance += (work.width + next.width) / 2 + (work.panel && next.panel ? panelGap : galleryGap);
    return { ...work, angle };
  });
}

export function nearestLap(angle, reference) {
  return angle + LAP * Math.round((reference - angle) / LAP);
}

export function walkPoint(angle, out) {
  return out.set((OVAL.x - railInset) * Math.cos(angle), 1.51, -(OVAL.z - railInset) * Math.sin(angle));
}

export function placeWork(group, angle, height) {
  group.position.set(OVAL.x * Math.cos(angle), height, -OVAL.z * Math.sin(angle));
  group.rotation.y = Math.atan2(-OVAL.z * Math.cos(angle), OVAL.x * Math.sin(angle));
}

// Height of the plaster above the work's tangent plane at local horizontal x.
// This is the near intersection of the inward normal ray with the ellipse.
export function plasterDepth(angle, x) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const norm = Math.hypot(OVAL.z * cos, OVAL.x * sin);
  const nx = -OVAL.z * cos / norm, nz = OVAL.x * sin / norm;
  const px = (OVAL.x * cos + nz * x) / OVAL.x;
  const pz = (-OVAL.z * sin - nx * x) / OVAL.z;
  const dx = nx / OVAL.x, dz = nz / OVAL.z;
  const b = px * dx + pz * dz;
  const c = px * px + pz * pz - 1;
  return c / (-b + Math.sqrt(Math.max(0, b * b - (dx * dx + dz * dz) * c)));
}

export function wallPatch(angle, width, height, x = 0, y = 0, lift = 0.002) {
  const geometry = new THREE.PlaneGeometry(width, height, Math.max(2, Math.ceil(width / 0.065)), 1);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const offset = x + p.getX(i);
    p.setXYZ(i, offset, y + p.getY(i), plasterDepth(angle, offset) + lift);
  }
  return geometry;
}

// Rounded projections of the inner wall carry lettering on their leading slopes.
export function wallPoint(angle, inner, offset, out) {
  let projection = 0;
  if (inner) {
    for (const center of BAYS) {
      const delta = THREE.MathUtils.euclideanModulo(angle - center + Math.PI, TURN) - Math.PI;
      projection += 0.39 * Math.exp(-0.5 * (delta / 0.097) ** 2);
    }
  }
  const axes = inner ? CORE : OVAL;
  const inset = inner ? projection + offset : -offset;
  return out.set((axes.x + inset) * Math.cos(angle), 0, -(axes.z + inset) * Math.sin(angle));
}
