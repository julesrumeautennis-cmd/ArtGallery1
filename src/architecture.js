import * as THREE from 'three';

export const RADIUS = 5.12;
export const CEILING = 3.17;
export const TAU = Math.PI * 2;

export function mount(angle, height, radius = RADIUS) {
  const group = new THREE.Group();
  group.position.set(radius * Math.cos(angle), height, -radius * Math.sin(angle));
  group.rotation.y = angle - Math.PI / 2;
  return group;
}

// The installation photograph shows five animal panels on one wall and two
// around a right angle. Both straight faces sit within the circular itinerary.
function panelWall(order, distance, y) {
  const corner = mount(3.4, y, RADIUS - 0.14);
  const left = order <= 5;
  const twist = THREE.MathUtils.degToRad(left ? 20 : -70);
  const direction = left ? -1 : 1;
  corner.translateX(direction * Math.cos(twist) * distance);
  corner.translateZ(-direction * Math.sin(twist) * distance);
  corner.rotateY(twist);
  return corner;
}
export function animalPanelMount(work) {
  const order = work.order;
  const distance = 0.19 + (order <= 5 ? 5 - order : order - 6) * 0.335;
  return panelWall(order, distance, work.center);
}

// The paper, paint and soft shadow follow the surface even when a wide mark
// spans several degrees of the circular wall. Local +Z points into the room.
export function wallPatch(width, height, x = 0, y = 0, lift = 0.002) {
  const geometry = new THREE.PlaneGeometry(width, height, Math.max(2, Math.ceil(width / 0.12)), 1);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const offset = p.getX(i) + x;
    const a = offset / RADIUS;
    p.setXYZ(i, Math.sin(a) * (RADIUS - lift), p.getY(i) + y, RADIUS - Math.cos(a) * (RADIUS - lift));
  }
  return geometry;
}

function wallArc(radius, start, end, height, inner, works) {
  const columns = Math.ceil((end - start) * 60),
    rows = 38;
  const vertices = [],
    colors = [],
    indices = [];
  const c = new THREE.Color();
  for (let j = 0; j <= rows; j++) {
    const y = (height * j) / rows;
    for (let i = 0; i <= columns; i++) {
      const angle = start + ((end - start) * i) / columns;
      vertices.push(radius * Math.cos(angle), y, -radius * Math.sin(angle));
      const daylight = 0.014 * Math.cos(angle - 0.5) + 0.01 * Math.cos(2 * angle);
      let wash = 0;
      if (!inner) {
        for (const w of works) {
          if (w.panel) continue;
          const dx = radius * Math.atan2(Math.sin(angle - w.angle), Math.cos(angle - w.angle));
          const spread = 0.73 + y * 0.1;
          const dy = (y - 1.86) / 1.38;
          wash = Math.max(wash, 0.059 * Math.exp((-dx * dx) / (spread * spread) - dy * dy));
        }
      }
      const edge = 0.06 * Math.exp(-y / 0.16) + 0.035 * Math.exp(-(height - y) / 0.26);
      const shade = (inner ? 0.899 : 0.915) + daylight + wash - edge;
      c.setRGB(shade + 0.009, shade + 0.007, shade + 0.003, THREE.SRGBColorSpace);
      colors.push(c.r, c.g, c.b);
      if (i < columns && j < rows) {
        const n = j * (columns + 1) + i;
        indices.push(n, n + 1, n + columns + 1, n + 1, n + columns + 2, n + columns + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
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
  const outer = wallArc(RADIUS, 0, TAU, CEILING, false, works);
  room.add(outer);

  const floorGeom = new THREE.PlaneGeometry(11, 11, 100, 100);
  floorGeom.rotateX(-Math.PI / 2);
  const p = floorGeom.attributes.position,
    shade = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      r = Math.hypot(x, z);
    const edge = Math.max(0, RADIUS - r);
    const contact = 0.12 * Math.exp(-edge / 0.27);
    const daylight = 0.94 + 0.054 * Math.sin(x * 0.71 - z * 0.43);
    const v = daylight - contact;
    shade.push(v, v, v);
  }
  floorGeom.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const oak = textureLoader.load('./room/oak.webp', invalidate);
  oak.colorSpace = THREE.SRGBColorSpace;
  oak.wrapS = oak.wrapT = THREE.MirroredRepeatWrapping;
  oak.repeat.set(9, 7);
  oak.anisotropy = 8;
  room.add(new THREE.Mesh(floorGeom, new THREE.MeshBasicMaterial({ map: oak, vertexColors: true })));
  const ceiling = new THREE.Mesh(
    new THREE.CircleGeometry(RADIUS + 0.06, 160),
    new THREE.MeshBasicMaterial({ color: 0xe9e8e2 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = CEILING;
  room.add(ceiling);

  const skirting = new THREE.Mesh(
    new THREE.CylinderGeometry(RADIUS - 0.004, RADIUS - 0.004, 0.043, 288, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xe4e0d8, side: THREE.DoubleSide }),
  );
  skirting.position.y = 0.0216;
  room.add(skirting);
  const rail = new THREE.Mesh(
    new THREE.CylinderGeometry(RADIUS - 0.006, RADIUS - 0.006, 0.004, 288, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xc7c3b9, side: THREE.DoubleSide }),
  );
  rail.position.y = 0.043;
  room.add(rail);

  const core = wallArc(2.23, -0.36, TAU - 0.36, CEILING, true, []);
  room.add(core);
  const pierMaterials = [0xe5e4df, 0xe9e9e3, 0xf2f1eb, 0xe5e4de, 0xe3e2dd, 0xedede7].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  // Short freestanding returns recall the entrance piers in the installation photographs.
  const solids = [outer, core];
  for (const a of [0.7, 2.8, 4.9]) {
    const pier = mount(a, CEILING / 2, 2.36);
    const plinth = box(0.82, CEILING, 0.56, pierMaterials, 0, 0, 0);
    pier.add(plinth);
    room.add(pier);
    solids.push(plinth);
    const lettering = printedCard(
      [
        ['JUAN PABLO GARZA', 25, 43, '500 58px Arial', '#232522'],
        ['The Door, the Table,', 25, 118, 'italic 62px Georgia', '#2b2c27'],
        ['and the Local Group', 25, 187, 'italic 62px Georgia', '#2b2c27'],
      ],
      true,
    );
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(a === 0.7 ? 0.365 : 0.65, a === 0.7 ? 0.16 : 0.285),
      new THREE.MeshBasicMaterial({ map: lettering, transparent: true, depthWrite: false }),
    );
    sign.rotation.y = a === 0.7 ? Math.PI / 2 : Math.PI;
    if (a === 0.7) sign.position.set(0.414, -0.02, -0.093);
    else sign.position.set(0, -0.02, -0.282);
    pier.add(sign);
  }
  for (const [order, length] of [
    [5, 1.78],
    [6, 0.79],
  ]) {
    const surface = panelWall(order, length / 2, CEILING / 2);
    const sectionMaterials = [
      0xe6e5df,
      0xe2e1db,
      0xf1f0eb,
      0xdbd9d4,
      order === 5 ? 0xf0efeb : 0xe9e8e4,
      0xe3e2dc,
    ].map((color) => new THREE.MeshBasicMaterial({ color }));
    const wall = box(length, CEILING, 0.92, sectionMaterials, 0, 0, -0.46);
    surface.add(wall);
    surface.add(
      box(
        length,
        0.042,
        0.004,
        new THREE.MeshBasicMaterial({ color: 0xe0dcd4 }),
        0,
        -CEILING / 2 + 0.021,
        0.002,
      ),
    );
    room.add(surface);
    solids.push(wall);
  }
  const beam = [0x6f5554, 0x665251, 0x7d6360, 0x685452, 0x765e5a, 0x735c59].map(
    (color) => new THREE.MeshBasicMaterial({ color }),
  );
  const lightWhite = new THREE.MeshBasicMaterial({ color: 0xfffef8 });
  const housing = new THREE.MeshBasicMaterial({ color: 0xc1c0b8 });
  const cable = new THREE.MeshBasicMaterial({ color: 0xa9aaa2 });
  for (const x of [-3.35, 0, 3.35]) {
    const length = 2 * Math.sqrt(RADIUS * RADIUS - x * x);
    room.add(
      box(0.09, 0.145, length, beam, x, CEILING - 0.075, 0),
      box(0.145, 0.025, length, beam, x, CEILING - 0.152, 0),
    );
  }
  const crossLength = 2 * Math.sqrt(RADIUS * RADIUS - 2.35 * 2.35) + 0.1;
  room.add(box(crossLength, 0.085, 0.095, beam, 0, CEILING - 0.042, -2.35));
  for (const x of [-3.28, 0, 3.28]) {
    for (const z of [-3.05, -1.01, 1.01, 3.05]) {
      if (Math.hypot(x, z) > RADIUS - 0.65) continue;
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
