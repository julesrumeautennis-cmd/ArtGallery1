import * as THREE from 'three';

const CEILING = 3.17;
const HALF_WIDTH = 3.25;
const HALF_LENGTH = 10;
const RUN = 14;
const STRAIGHT = 2.8;
const TRACK = 1.45;

// Each half lap follows one long wall and then rounds the end of the partition.
function leg(angle) {
  const phase = THREE.MathUtils.euclideanModulo(angle + 0.60, 2 * Math.PI);
  return { t: phase % Math.PI, side: phase < Math.PI ? 1 : -1 };
}

export function walkPoint(angle, out) {
  const { t, side } = leg(angle);
  if (t <= STRAIGHT) return out.set(side * TRACK, 1.51, side * (RUN / 2 - RUN * t / STRAIGHT));
  const turn = Math.PI * (t - STRAIGHT) / (Math.PI - STRAIGHT);
  return out.set(side * TRACK * Math.cos(turn), 1.51, -side * (RUN / 2 + TRACK * Math.sin(turn)));
}

export function mount(angle, height) {
  const { t, side } = leg(angle);
  const group = new THREE.Group();
  group.position.set(side * HALF_WIDTH, height, side * (RUN / 2 - RUN * t / STRAIGHT));
  group.rotation.y = -side * Math.PI / 2;
  return group;
}

export function wallPatch(width, height, x = 0, y = 0, lift = 0.002) {
  return new THREE.PlaneGeometry(width, height).translate(x, y, lift);
}

function wall(width, angle, x, z, works) {
  const geometry = new THREE.PlaneGeometry(width, CEILING, Math.ceil(width * 9), 38);
  const vertices = geometry.attributes.position;
  const colors = [], c = new THREE.Color();
  const anchors = works.filter(w => !w.panel).map(w => mount(w.angle, w.center).position);
  for (let i = 0; i < vertices.count; i++) {
    const offset = vertices.getX(i), y = vertices.getY(i) + CEILING / 2;
    const wx = x + offset * Math.cos(angle), wz = z - offset * Math.sin(angle);
    let wash = 0;
    for (const anchor of anchors) {
      const d2 = (anchor.x - wx) ** 2 + (anchor.z - wz) ** 2;
      wash = Math.max(wash, 0.059 * Math.exp(-d2 / (0.73 + y * 0.1) ** 2 - ((y - 1.86) / 1.38) ** 2));
    }
    const shade = 0.915 + 0.014 * Math.cos(angle - 0.5) + wash
      - 0.06 * Math.exp(-y / 0.16) - 0.035 * Math.exp(-(CEILING - y) / 0.26);
    c.setRGB(shade + 0.009, shade + 0.007, shade + 0.003, THREE.SRGBColorSpace);
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const face = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }));
  face.rotation.y = angle;
  face.position.set(x, CEILING / 2, z);
  for (const [height, y, color] of [[0.043, 0.0215, 0xe4e0d8], [0.004, 0.043, 0xc7c3b9]]) {
    face.add(box(width, height, 0.006, new THREE.MeshBasicMaterial({ color }), 0, y - CEILING / 2, 0.003));
  }
  return face;
}

function box(width, height, depth, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  return mesh;
}

function printedCard(lines, title = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = title ? 340 : 250;
  const ctx = canvas.getContext('2d');
  if (!title) {
    ctx.fillStyle = '#edede8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.textBaseline = 'top';
  for (const [str, x, y, font, color] of lines) {
    ctx.fillStyle = color || '#252821';
    ctx.font = font;
    ctx.fillText(str, x, y, canvas.width - x - 22);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function artworkLabel(work, width, height) {
  const short = work.title;
  const texture = printedCard([
    ['Juan Pablo Garza', 25, 18, '47px Georgia'],
    [short, 25, 80, 'italic 45px Georgia'],
    [work.year ? String(work.year) : 'Installation detail', 25, 165, '28px monospace', '#4d5047'],
  ]);
  const labelWidth = Math.min(0.32, Math.max(0.24, width));
  const mesh = new THREE.Mesh(
    wallPatch(
      labelWidth,
      labelWidth * 0.325,
      -width * 0.48 + labelWidth * 0.5,
      -height * 0.5 - 0.077,
      0.0042,
    ),
    new THREE.MeshBasicMaterial({ map: texture }),
  );
  mesh.userData.work = work;
  return mesh;
}

export function makeArchitecture(scene, works, textureLoader, invalidate) {
  const room = new THREE.Group();
  scene.add(room);
  const solids = [];
  for (const side of [-1, 1]) {
    solids.push(wall(HALF_LENGTH * 2, -side * Math.PI / 2, side * HALF_WIDTH, 0, works));
    solids.push(wall(HALF_WIDTH * 2, side > 0 ? Math.PI : 0, 0, side * HALF_LENGTH, []));
  }
  room.add(...solids);
  const floorGeom = new THREE.PlaneGeometry(2 * HALF_WIDTH, 2 * HALF_LENGTH, 70, 180);
  floorGeom.rotateX(-Math.PI / 2);
  const p = floorGeom.attributes.position,
    shade = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    const edge = Math.max(0, Math.min(HALF_WIDTH - Math.abs(x), HALF_LENGTH - Math.abs(z)));
    const contact = 0.12 * Math.exp(-edge / 0.27);
    const daylight = 0.94 + 0.054 * Math.sin(x * 0.71 - z * 0.43);
    const v = daylight - contact;
    shade.push(v, v, v);
  }
  floorGeom.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const oak = textureLoader.load('./room/oak.webp', invalidate);
  oak.colorSpace = THREE.SRGBColorSpace;
  oak.wrapS = oak.wrapT = THREE.MirroredRepeatWrapping;
  oak.repeat.set(9 * 2 * HALF_WIDTH / 11, 7 * 2 * HALF_LENGTH / 11);
  oak.anisotropy = 8;
  room.add(new THREE.Mesh(floorGeom, new THREE.MeshBasicMaterial({ map: oak, vertexColors: true })));
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * HALF_WIDTH, 2 * HALF_LENGTH),
    new THREE.MeshBasicMaterial({ color: 0xe9e8e2 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING;
  room.add(ceiling);

  const pierMaterials = [0xe5e4df, 0xe9e9e3, 0xf2f1eb, 0xe5e4de, 0xe3e2dd, 0xedede7].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  const core = box(0.24, CEILING, 13, pierMaterials, 0, CEILING / 2, 0);
  solids.push(core);
  room.add(core);
  for (const z of [-4.6, 0, 4.6]) {
    const pier = box(0.53, CEILING, 0.82, pierMaterials, 0, CEILING / 2, z);
    room.add(pier);
    solids.push(pier);
    const lettering = printedCard(
      [
        ['JUAN PABLO GARZA', 25, 43, '500 58px Arial', '#232522'],
        ['The Door, the Table,', 25, 118, 'italic 62px Georgia', '#2b2c27'],
        ['and the Local Group', 25, 187, 'italic 62px Georgia', '#2b2c27'],
      ],
      true,
    );
    for (const side of [-1, 1]) {
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.285),
        new THREE.MeshBasicMaterial({ map: lettering, transparent: true, depthWrite: false }));
      sign.rotation.y = side * Math.PI / 2;
      sign.position.set(side * 0.267, -0.02, 0);
      pier.add(sign);
    }
  }
  const beam = [0x6f5554, 0x665251, 0x7d6360, 0x685452, 0x765e5a, 0x735c59].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  const lightWhite = new THREE.MeshBasicMaterial({ color: 0xfffef8 });
  const housing = new THREE.MeshBasicMaterial({ color: 0xc1c0b8 });
  const cable = new THREE.MeshBasicMaterial({ color: 0xa9aaa2 });
  for (const x of [-2.1, 0, 2.1]) {
    const length = 2 * HALF_LENGTH;
    room.add(
      box(0.09, 0.145, length, beam, x, CEILING - 0.075, 0),
      box(0.145, 0.025, length, beam, x, CEILING - 0.152, 0),
    );
  }
  const crossLength = 2 * HALF_WIDTH;
  room.add(box(crossLength, 0.085, 0.095, beam, 0, CEILING - 0.042, -2.35));
  for (const x of [-2.1, 2.1]) {
    for (const z of [-8, -4, 0, 4, 8]) {
      const length = 1.64;
      room.add(
        box(0.037, 0.036, length, housing, x + 0.29, CEILING - 0.245, z),
        box(0.032, 0.009, length - 0.02, lightWhite, x + 0.29, CEILING - 0.268, z),
      );
      for (const end of [-0.6, 0.6])
        room.add(box(0.006, 0.22, 0.006, cable, x + 0.29, CEILING - 0.11, z + end));
    }
  }
  // Neutral illumination for the textured GLBs; the Gaussian colours already include lighting.
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xe6dfd1, 2.05));
  const sun = new THREE.DirectionalLight(0xfffbf4, 1.45);
  sun.position.set(1.8, 5, 2.8);
  scene.add(sun);
  return solids;
}
