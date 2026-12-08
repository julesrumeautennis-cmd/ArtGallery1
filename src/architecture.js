import * as THREE from 'three';

const CEILING = 3.17;
const OUTER = 5.8;
const INNER = 1.65;
const TRACK = 3.5;
const TAU = Math.PI * 2;
// Place the joins between groups of works, keeping the animal frieze on one face.
const joins = [-0.27, 0.39, 0.72, 1.27, 1.94, 2.45, 3.14, 3.85, 4.58, 5.05, 5.52, TAU - 0.27];
const faces = joins.slice(1).map((end, i) => {
  const start = joins[i], mid = (start + end) / 2, half = (end - start) / 2;
  return { end, mid, half };
});

export function walkPoint(angle, out) {
  return out.set(TRACK * Math.cos(angle), 1.51, -TRACK * Math.sin(angle));
}

export function mount(angle, height) {
  const phase = THREE.MathUtils.euclideanModulo(angle - joins[0], TAU) + joins[0];
  const face = faces.find(f => phase < f.end) ?? faces[0];
  const radius = OUTER * Math.cos(face.half) / Math.cos(phase - face.mid);
  const group = new THREE.Group();
  group.position.set(radius * Math.cos(phase), height, -radius * Math.sin(phase));
  group.rotation.y = face.mid - Math.PI / 2;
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
  for (const { mid, half } of faces) {
    for (const radius of [INNER, OUTER]) {
      const apothem = radius * Math.cos(half);
      const yaw = mid + (radius === INNER ? Math.PI / 2 : -Math.PI / 2);
      solids.push(wall(2 * radius * Math.sin(half), yaw, apothem * Math.cos(mid),
        -apothem * Math.sin(mid), radius === OUTER ? works : []));
    }
  }
  room.add(...solids);
  const floorGeom = new THREE.PlaneGeometry(2 * OUTER, 2 * OUTER, 110, 110);
  floorGeom.rotateX(-Math.PI / 2);
  const p = floorGeom.attributes.position,
    shade = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    const edge = Math.max(0, Math.min(OUTER - Math.hypot(x, z), Math.hypot(x, z) - INNER));
    const contact = 0.12 * Math.exp(-edge / 0.27);
    const daylight = 0.94 + 0.054 * Math.sin(x * 0.71 - z * 0.43);
    const v = daylight - contact;
    shade.push(v, v, v);
  }
  floorGeom.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const oak = textureLoader.load('./room/oak.webp', invalidate);
  oak.colorSpace = THREE.SRGBColorSpace;
  oak.wrapS = oak.wrapT = THREE.MirroredRepeatWrapping;
  oak.repeat.set(9 * 2 * OUTER / 11, 7 * 2 * OUTER / 11);
  oak.anisotropy = 8;
  room.add(new THREE.Mesh(floorGeom, new THREE.MeshBasicMaterial({ map: oak, vertexColors: true })));
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * OUTER, 2 * OUTER),
    new THREE.MeshBasicMaterial({ color: 0xe9e8e2 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING;
  room.add(ceiling);

  const pierMaterials = [0xe5e4df, 0xe9e9e3, 0xf2f1eb, 0xe5e4de, 0xe3e2dd, 0xedede7].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  const lettering = printedCard(
      [
        ['JUAN PABLO GARZA', 25, 43, '500 58px Arial', '#232522'],
        ['The Door, the Table,', 25, 118, 'italic 62px Georgia', '#2b2c27'],
        ['and the Local Group', 25, 187, 'italic 62px Georgia', '#2b2c27'],
      ],
      true,
    );
  const signMaterial = new THREE.MeshBasicMaterial({ map: lettering, transparent: true, depthWrite: false });
  const yellow = new THREE.MeshBasicMaterial({ color: 0xf6c744 });
  for (const [index, angle] of [0.55, 1.9, 3.42, 5.03].entries()) {
    const fin = new THREE.Group();
    fin.rotation.y = angle;
    const radius = INNER + 0.36;
    fin.position.set(radius * Math.cos(angle), CEILING / 2, -radius * Math.sin(angle));
    const pier = box(1.15, CEILING, 0.19, index === 1 ? yellow : pierMaterials, 0, 0, 0);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.39), signMaterial);
    sign.position.set(0.08, -0.01, 0.097);
    fin.add(pier, sign);
    solids.push(pier);
    room.add(fin);
  }
  const beam = [0x6f5554, 0x665251, 0x7d6360, 0x685452, 0x765e5a, 0x735c59].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  const lightWhite = new THREE.MeshBasicMaterial({ color: 0xfffef8 });
  const housing = new THREE.MeshBasicMaterial({ color: 0xc1c0b8 });
  const cable = new THREE.MeshBasicMaterial({ color: 0xa9aaa2 });
  for (const z of [-4.2, 0, 4.2]) {
    room.add(box(2 * OUTER, 0.19, 0.13, beam, 0, CEILING - 0.096, z),
      box(2 * OUTER, 0.024, 0.18, beam, 0, CEILING - 0.2, z));
  }
  for (const x of [-3.4, 3.4]) {
    room.add(box(0.13, 0.15, 2 * OUTER, beam, x, CEILING - 0.076, 0));
  }
  for (const z of [-4.85, -3.25, -1.62, 0, 1.62, 3.25, 4.85]) {
    for (const x of [-3.6, -1.2, 1.2, 3.6]) {
      if (Math.hypot(x, z) > OUTER + 0.25) continue;
      room.add(box(2.12, 0.044, 0.059, housing, x, CEILING - 0.32, z),
        box(2.10, 0.032, 0.061, lightWhite, x, CEILING - 0.349, z));
      for (const end of [-0.84, 0.84]) {
        room.add(box(0.008, 0.30, 0.008, cable, x + end, CEILING - 0.15, z));
      }
    }
  }
  // Neutral illumination for the textured GLBs; the Gaussian colours already include lighting.
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xe6dfd1, 2.05));
  const sun = new THREE.DirectionalLight(0xfffbf4, 1.45);
  sun.position.set(1.8, 5, 2.8);
  scene.add(sun);
  return solids;
}
