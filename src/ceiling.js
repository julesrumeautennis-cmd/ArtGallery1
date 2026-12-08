import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CORE, HEIGHT, OVAL } from './layout.js';

const lampLength = 1.44;
const lampY = HEIGHT - 0.36;
const girders = [-2.38, 2.38];
const joists = [-2.16, 2.16];
const lamps = [];
const links = [];

function halfSpan(axes, z) {
  return axes.x * Math.sqrt(Math.max(0, 1 - (z / axes.z) ** 2));
}

// Fit complete suspended battens between the plaster walls, including the ends
// of the oval. A row shares one conduit, with short sleeves between its lamps.
for (let row = -3; row <= 3; row++) {
  const z = row * 1.26;
  const outer = halfSpan(OVAL, Math.abs(z) + 0.06) - 0.10;
  const inner = halfSpan({ x: CORE.x + 0.39, z: CORE.z + 0.39 }, Math.max(0, Math.abs(z) - 0.06));
  const spans = inner > 0 ? [[-outer, -inner - 0.07], [inner + 0.07, outer]] : [[-outer, outer]];
  for (const [start, end] of spans) {
    const pitch = lampLength + 0.22;
    const count = Math.floor((end - start + 0.22) / pitch);
    for (let i = 0; i < count; i++) {
      const x = (start + end) / 2 + (i - (count - 1) / 2) * pitch;
      lamps.push([x, z]);
      if (i < count - 1) links.push([x + pitch / 2, z]);
    }
  }
}

export function lampWash(x, z, spread) {
  let flux = 0;
  for (const [cx, cz] of lamps) {
    const dx = Math.max(0, Math.abs(x - cx) - lampLength / 2);
    const r2 = dx * dx + (z - cz) ** 2;
    flux += Math.exp(-r2 / spread);
  }
  return flux;
}

// Indirect shadow where each timber meets the plaster at the perimeter.
export function beamShadow(x, y, z) {
  const cross = Math.max(0, Math.min(...girders.map(v => Math.abs(z - v))) - 0.105);
  const along = Math.max(0, Math.min(...joists.map(v => Math.abs(x - v))) - 0.08);
  const d = Math.min(Math.hypot(cross, Math.max(0, HEIGHT - 0.30 - y)),
    Math.hypot(along, Math.max(0, HEIGHT - 0.22 - y)));
  return 0.082 * Math.exp(-d / 0.11);
}

function ceilingPlaster() {
  const geometry = new THREE.PlaneGeometry(2 * OVAL.x, 2 * OVAL.z, 172, 156);
  geometry.rotateX(Math.PI / 2);
  const p = geometry.attributes.position, colors = [], c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const girder = Math.min(...girders.map(v => Math.abs(z - v)));
    const joist = Math.min(...joists.map(v => Math.abs(x - v)));
    const contact = Math.max(0.115 * Math.exp(-girder / 0.19), 0.095 * Math.exp(-joist / 0.16));
    const edge = Math.max(0, (1 - Math.hypot(x / OVAL.x, z / OVAL.z)) * OVAL.z);
    const glow = lampWash(x, z, 0.23);
    const value = 0.885 + 0.053 * glow - contact - 0.059 * Math.exp(-edge / 0.2);
    c.setRGB(value + 0.024, value + 0.016, value, THREE.SRGBColorSpace);
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }));
  mesh.position.y = HEIGHT;
  return mesh;
}

function axialCylinder(radius, length, segments = 12) {
  return new THREE.CylinderGeometry(radius, radius, length, segments).rotateZ(Math.PI / 2);
}

export function installCeiling(room, loader, invalidate) {
  room.add(ceilingPlaster());
  const grain = loader.load('./room/stained-timber.webp', invalidate);
  grain.colorSpace = THREE.SRGBColorSpace;
  grain.wrapS = grain.wrapT = THREE.MirroredRepeatWrapping;
  grain.repeat.set(8, 1);
  grain.anisotropy = 4;
  const wood = new THREE.MeshStandardMaterial({
    map: grain, roughness: 0.67, bumpMap: grain, bumpScale: 0.0012,
  });
  function timber(length, height, width, x, z, yaw) {
    const beam = new THREE.Mesh(new RoundedBoxGeometry(length, height, width, 2, 0.008), wood);
    beam.rotation.y = yaw;
    beam.position.set(x, HEIGHT - height / 2 + 0.007, z);
    room.add(beam);
  }
  for (const z of girders) timber(2 * OVAL.x, 0.30, 0.21, 0, z, 0);
  for (const x of joists) timber(2 * OVAL.z, 0.22, 0.16, x, 0, Math.PI / 2);

  const enamel = new THREE.MeshStandardMaterial({ color: 0xe0e0d5, roughness: 0.38, metalness: 0.14 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xa6a9a4, roughness: 0.4, metalness: 0.32 });
  const socket = new THREE.MeshStandardMaterial({ color: 0xa0b5a9, roughness: 0.47 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0xbac7c3, emissive: 0xfffcf2, emissiveIntensity: 0.86, roughness: 0.25,
  });
  function fit(geometry, material, offsets, centers = lamps) {
    const mesh = new THREE.InstancedMesh(geometry, material, centers.length * offsets.length);
    const matrix = new THREE.Matrix4();
    let i = 0;
    for (const [x, z] of centers) {
      for (const [dx, y, dz] of offsets) mesh.setMatrixAt(i++, matrix.makeTranslation(x + dx, y, z + dz));
    }
    room.add(mesh);
  }
  const ends = (x, y, z = 0) => [[-x, y, z], [x, y, z]];
  const hooks = lampLength * 0.37;
  const suspension = HEIGHT - lampY - 0.02;
  fit(new THREE.CylinderGeometry(0.020, 0.020, 0.010, 16), metal, ends(hooks, HEIGHT - 0.006));
  fit(new THREE.CylinderGeometry(0.0036, 0.0036, suspension, 8), metal, ends(hooks, HEIGHT - suspension / 2));
  fit(new THREE.CylinderGeometry(0.010, 0.009, 0.023, 10), metal, ends(hooks, lampY + 0.02));
  fit(new RoundedBoxGeometry(lampLength, 0.030, 0.056, 2, 0.004), enamel, [[0, lampY, 0]]);
  // A curved opal lens sits below the lip of the folded metal channel.
  const profile = new THREE.Shape();
  profile.moveTo(-0.024, 0.002);
  profile.lineTo(0.024, 0.002);
  profile.lineTo(0.024, -0.012);
  profile.bezierCurveTo(0.024, -0.028, -0.024, -0.028, -0.024, -0.012);
  profile.closePath();
  const lens = new THREE.ExtrudeGeometry(profile, { depth: lampLength - 0.028, bevelEnabled: false, curveSegments: 8 });
  lens.translate(0, 0, -(lampLength - 0.028) / 2).rotateY(Math.PI / 2);
  fit(lens, glass, [[0, lampY - 0.014, 0]]);
  fit(new RoundedBoxGeometry(0.014, 0.055, 0.059, 2, 0.004), enamel, ends(lampLength / 2 - 0.006, lampY - 0.008));
  fit(axialCylinder(0.009, 0.005), socket, ends(lampLength / 2 + 0.002, lampY - 0.017));
  fit(axialCylinder(0.006, 0.22), metal, [[0, lampY + 0.006, 0]], links);

  // Local optical halo around each tube, depth-tested against the tray and walls.
  const glow = document.createElement('canvas');
  glow.width = 256;
  glow.height = 32;
  const ctx = glow.getContext('2d');
  ctx.filter = 'blur(4px)';
  ctx.fillStyle = '#fff9e8';
  ctx.fillRect(9, 13, 238, 6);
  const halo = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(glow), transparent: true, opacity: 0.22,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  fit(new THREE.PlaneGeometry(lampLength + 0.12, 0.15), halo, [[0, lampY - 0.025, 0]]);
  fit(new THREE.PlaneGeometry(lampLength + 0.12, 0.15).rotateX(Math.PI / 2), halo, [[0, lampY - 0.032, 0]]);
}
