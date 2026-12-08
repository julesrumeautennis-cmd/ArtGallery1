import * as THREE from 'three';

import { BAYS, CORE, HEIGHT, OVAL, wallPatch, wallPoint } from './layout.js';
import { beamShadow, installCeiling, lampWash } from './ceiling.js';

const TURN = 2 * Math.PI;

// The skirting, paint and wall lettering all use the same continuous profile.
function wallStrip(inner, bottom, height, offset, start = 0, end = TURN, columns = 512, rows = 1) {
  const g = new THREE.PlaneGeometry(1, 1, columns, rows);
  const pos = g.attributes.position, uv = g.attributes.uv;
  const point = new THREE.Vector3();
  for (let col = 0; col <= columns; col++) {
    wallPoint(start + (end - start) * col / columns, inner, offset, point);
    for (let row = 0; row <= rows; row++) {
      const i = row * (columns + 1) + col;
      pos.setXYZ(i, point.x, bottom + height * uv.getY(i), point.z);
    }
  }
  return g;
}

function plaster(inner) {
  const g = wallStrip(inner, 0, HEIGHT, 0, 0, TURN, 512, 32);
  const pos = g.attributes.position, colors = [], c = new THREE.Color();
  const side = inner ? THREE.FrontSide : THREE.BackSide;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const edge = 0.04 * Math.exp(-y / 0.17) + 0.033 * Math.exp(-(HEIGHT - y) / 0.17);
    const wash = lampWash(x, z, 1.05) * Math.exp(-((HEIGHT - 0.55 - y) ** 2) / 1.95);
    const daylight = 0.012 * Math.cos(x * 0.58 - z * 0.32);
    const shade = (inner ? 0.895 : 0.923) + daylight + 0.044 * wash - edge - beamShadow(x, y, z);
    c.setRGB(shade + 0.012, shade + 0.009, shade + 0.002, THREE.SRGBColorSpace);
    colors.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side }));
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
      work.angle,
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

export function makeArchitecture(scene, textureLoader, invalidate) {
  const room = new THREE.Group();
  scene.add(room);
  const walls = [plaster(false), plaster(true)];
  room.add(...walls);
  const solids = [];
  for (const inner of [false, true]) {
    const side = inner ? THREE.FrontSide : THREE.BackSide;
    // Picking only needs the wall outline; the vertical subdivisions carry lighting.
    const collider = new THREE.Mesh(wallStrip(inner, 0, HEIGHT, 0), walls[Number(inner)].material);
    collider.visible = false;
    room.add(collider);
    solids.push(collider);
    for (const [y, height, lift, color] of [[0, 0.043, 0.006, 0xe5e1d9], [0.043, 0.004, 0.007, 0xc8c5bd]]) {
      room.add(new THREE.Mesh(wallStrip(inner, y, height, lift), new THREE.MeshBasicMaterial({ side, color })));
    }
  }
  const floorGeom = new THREE.PlaneGeometry(2 * OVAL.x, 2 * OVAL.z, 110, 110);
  floorGeom.rotateX(-Math.PI / 2);
  const p = floorGeom.attributes.position, shades = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const outerEdge = OVAL.z * (1 - Math.hypot(x / OVAL.x, z / OVAL.z));
    const innerEdge = CORE.z * (Math.hypot(x / CORE.x, z / CORE.z) - 1);
    const contact = 0.12 * Math.exp(-Math.max(0, Math.min(innerEdge, outerEdge)) / 0.27);
    const value = 0.94 + 0.054 * Math.sin(x * 0.71 - z * 0.43) - contact;
    shades.push(value, value, value);
  }
  floorGeom.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  const oak = textureLoader.load('./room/oak.webp', invalidate);
  oak.colorSpace = THREE.SRGBColorSpace;
  oak.wrapS = oak.wrapT = THREE.MirroredRepeatWrapping;
  oak.repeat.set(9 * 2 * OVAL.x / 11, 7 * 2 * OVAL.z / 11);
  oak.anisotropy = 8;
  room.add(new THREE.Mesh(floorGeom, new THREE.MeshBasicMaterial({ map: oak, vertexColors: true })));

  const goldenBay = BAYS[1];
  const paint = wallStrip(true, 0.047, HEIGHT - 0.047, 0.0018, goldenBay - 0.34, goldenBay + 0.19, 80, 16);
  const golden = [], tint = new THREE.Color();
  for (let i = 0; i < paint.attributes.position.count; i++) {
    const u = paint.attributes.uv.getX(i), v = paint.attributes.uv.getY(i);
    const shade = 0.95 + 0.04 * Math.cos(u * 3.5) - 0.035 * Math.exp(-v * 18);
    tint.setRGB(0.98 * shade, 0.795 * shade, 0.27 * shade, THREE.SRGBColorSpace);
    golden.push(tint.r, tint.g, tint.b);
  }
  paint.setAttribute('color', new THREE.Float32BufferAttribute(golden, 3));
  room.add(new THREE.Mesh(paint, new THREE.MeshBasicMaterial({ vertexColors: true })));

  const lettering = printedCard([
    ['JUAN PABLO GARZA', 25, 43, '500 58px Arial', '#232522'],
    ['The Door, the Table,', 25, 118, 'italic 62px Georgia', '#2b2c27'],
    ['and the Local Group', 25, 187, 'italic 62px Georgia', '#2b2c27'],
  ], true);
  const ink = new THREE.MeshBasicMaterial({ map: lettering, transparent: true, depthWrite: false });
  for (const center of BAYS) {
    room.add(new THREE.Mesh(wallStrip(true, 1.36, 0.36, 0.005, center - 0.25, center - 0.022, 40), ink));
  }
  installCeiling(room, textureLoader, invalidate);
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xe6dfd1, 2.05));
  const sun = new THREE.DirectionalLight(0xfffbf4, 1.45);
  sun.position.set(1.8, 5, 2.8);
  scene.add(sun);
  return solids;
}
