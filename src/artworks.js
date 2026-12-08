import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { artworkLabel } from './architecture.js';
import { nearestLap, placeWork, plasterDepth, wallPatch } from './layout.js';

function canvasOf(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, width, height);
  return { canvas, ctx };
}

function softShadow(image) {
  const w = 320,
    h = Math.min(680, Math.round((w * image.height) / image.width));
  const canvas = document.createElement('canvas');
  canvas.width = w + 48;
  canvas.height = h + 48;
  const ctx = canvas.getContext('2d');
  ctx.filter = 'blur(7px)';
  ctx.drawImage(image, 24, 24, w, h);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#484039';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, rx: canvas.width / w, ry: canvas.height / h };
}

// An image-based relief with cut-out boundaries gives the distant works depth
// while their full anisotropic Gaussians stream. The depth map uses the same crop.
function reliefGeometry(image, depthImage, w, h, d, lift) {
  const ny = Math.max(24, Math.min(100, Math.round((90 * h) / Math.max(w, h))));
  const nx = Math.max(15, Math.min(100, Math.round((ny * w) / h)));
  const resX = nx + 1,
    resY = ny + 1;
  const rgba = canvasOf(image, resX, resY).ctx.getImageData(0, 0, resX, resY).data;
  const depth = canvasOf(depthImage, resX, resY).ctx.getImageData(0, 0, resX, resY).data;
  // Extend reliable interior samples over the transparent antialias fringe.
  // Otherwise transparent RGB becomes black strips along an oblique profile.
  const closest = new Int32Array(resX * resY).fill(-1);
  const queue = [];
  for (let i = 0; i < closest.length; i++)
    if (rgba[i * 4 + 3] >= 225) {
      closest[i] = i;
      queue.push(i);
    }
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i],
      x = n % resX,
      y = Math.floor(n / resX);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      if (x + dx < 0 || x + dx >= resX || y + dy < 0 || y + dy >= resY) continue;
      const other = n + dx + dy * resX;
      if (closest[other] === -1) {
        closest[other] = closest[n];
        queue.push(other);
      }
    }
  }
  const positions = [],
    uv = [],
    indices = [],
    sidePos = [],
    sideColor = [];
  const color = new THREE.Color();
  for (let y = 0; y <= ny; y++)
    for (let x = 0; x <= nx; x++) {
      const u = x / nx,
        v = y / ny,
        o = y * resX + x;
      positions.push(
        (u - 0.5) * w,
        (0.5 - v) * h,
        lift + (d * depth[Math.max(0, closest[o]) * 4]) / 255,
      );
      uv.push(u, 1 - v);
    }
  function side(a, b) {
    for (const [p, front] of [
      [a, 1],
      [b, 1],
      [a, 0],
      [b, 1],
      [b, 0],
      [a, 0],
    ]) {
      sidePos.push(positions[p * 3], positions[p * 3 + 1], front ? positions[p * 3 + 2] : lift);
      const sample = Math.max(0, closest[p]) * 4;
      color.setRGB(
        rgba[sample] / 255,
        rgba[sample + 1] / 255,
        rgba[sample + 2] / 255,
        THREE.SRGBColorSpace,
      );
      color.multiplyScalar(front ? 0.83 : 0.66);
      sideColor.push(color.r, color.g, color.b);
    }
  }
  const cells = new Uint8Array(nx * ny);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const a = y * resX + x,
        b = a + 1,
        c = a + resX,
        e = c + 1;
      if (rgba[a * 4 + 3] + rgba[b * 4 + 3] + rgba[c * 4 + 3] + rgba[e * 4 + 3] < 135) continue;
      cells[y * nx + x] = 1;
      indices.push(a, c, b, b, c, e);
    }
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      if (!cells[y * nx + x]) continue;
      const a = y * resX + x,
        b = a + 1,
        c = a + resX,
        e = c + 1;
      if (!y || !cells[(y - 1) * nx + x]) side(a, b);
      if (y === ny - 1 || !cells[(y + 1) * nx + x]) side(c, e);
      if (!x || !cells[y * nx + x - 1]) side(a, c);
      if (x === nx - 1 || !cells[y * nx + x + 1]) side(b, e);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  sides.setAttribute('color', new THREE.Float32BufferAttribute(sideColor, 3));
  return { geometry, sides };
}

export function installWorks(scene, works, murals, renderer, onChange) {
  const loader = new THREE.TextureLoader(),
    gltfLoader = new GLTFLoader();
  const records = [],
    hits = [],
    byId = new Map();
  const simplify = renderer.capabilities.getMaxAnisotropy() < 4;
  const textureLimit = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const pendingSurfaces = [];
  let serial = 0,
    busy = 0,
    desired = new Set(),
    sparkStart = null;
  const useSpark = async () => {
    if (!sparkStart)
      sparkStart = import('@sparkjsdev/spark').then((mod) => {
        const spark = new mod.SparkRenderer({
          renderer,
          enableLod: false,
          onDirty: onChange,
          minSortIntervalMs: simplify ? 36 : 16,
        });
        scene.add(spark);
        return mod.SplatMesh;
      });
    return sparkStart;
  };

  for (const work of works) {
    const group = new THREE.Group();
    placeWork(group, work.angle, work.center);
    const { width: w, height: h, depth: d } = work;
    const lift = 0.004 + Math.max(plasterDepth(work.angle, -w / 2), plasterDepth(work.angle, w / 2));
    scene.add(group);
    const relief = new THREE.Group();
    group.add(relief);
    const record = { work, group, relief, lift, angle: work.angle, status: 'idle', last: 0, mask: null };
    records.push(record);
    byId.set(work.id, record);
    const pick = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.012, h + 0.015),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    pick.position.z = lift + d * 0.63;
    pick.visible = false;
    pick.userData.work = work;
    group.add(pick);
    hits.push(pick);
    if (!work.panel) {
      const card = artworkLabel(work, w, h);
      card.userData.isLabel = true;
      record.card = card;
      group.add(card);
      hits.push(card);
    }
    const url = work.panel ? work.photo : './surfaces/' + work.id + '.webp';
    const surface = loader.loadAsync(url).then((tex) => {
      tex.anisotropy = textureLimit;
      tex.colorSpace = THREE.SRGBColorSpace;
      const tiny = canvasOf(tex.image, 64, 64);
      record.mask = tiny.ctx.getImageData(0, 0, 64, 64).data;
      const shadow = softShadow(tex.image);
      const drop = new THREE.Mesh(
        wallPatch(work.angle, w * shadow.rx, h * shadow.ry, 0.012 + d * 0.12, -0.012 - d * 0.14, 0.003),
        new THREE.MeshBasicMaterial({
          map: shadow.texture,
          opacity: work.panel ? 0.23 : 0.27,
          transparent: true,
          depthWrite: false,
        }),
      );
      drop.renderOrder = 1;
      group.add(drop);
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.28, side: THREE.DoubleSide }),
      );
      face.position.z = lift + d * 0.53;
      relief.add(face);
      onChange();
      if (work.panel) {
        gltfLoader
          .loadAsync(work.model)
          .then((gltf) => {
            gltf.scene.position.z = lift;
            group.add(gltf.scene);
            relief.visible = false;
            onChange();
          })
          .catch(() => {});
      } else {
        const img = new Image();
        img.onload = () => {
          const { geometry, sides } = reliefGeometry(tex.image, img, w, h, d, lift);
          face.geometry.dispose();
          face.geometry = geometry;
          face.position.z = 0;
          relief.add(
            new THREE.Mesh(
              sides,
              new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
            ),
          );
          onChange();
        };
        img.src = './models/depth/' + work.id + '.png';
      }
    });
    pendingSurfaces.push(surface);
  }
  for (const m of murals) {
    const rec = byId.get(String(m.anchor).padStart(2, '0'));
    if (!rec) continue;
    const h = rec.work.height;
    const tex = loader.load(m.texture.replace(/^\//, './'), onChange);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = textureLimit;
    const decal = new THREE.Mesh(
      wallPatch(rec.work.angle, m.width * h, m.height * h, m.x * h, m.y * h, 0.0012),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    );
    rec.group.add(decal);
  }
  function warm(rec) {
    rec.status = 'loading';
    busy++;
    useSpark()
      .then((SplatMesh) => {
        const mesh = new SplatMesh({ url: './models/' + rec.work.id + '.spz', raycastable: false });
        return mesh.initialized.then(() => {
          mesh.position.z = rec.lift;
          mesh.scale.setScalar(rec.work.height);
          rec.gaussian = mesh;
          rec.group.add(mesh);
          rec.status = 'ready';
          mesh.visible = desired.has(rec);
          rec.relief.visible = !mesh.visible;
        });
      })
      .catch((error) => {
        rec.status = 'unavailable';
        console.warn('Reconstruction ' + rec.work.id, error);
      })
      .finally(() => {
        busy--;
        onChange();
        schedule();
      });
  }
  function schedule() {
    for (const rec of desired) {
      if (busy >= 2) break;
      if (rec.status === 'idle') warm(rec);
    }
    const cache = records.filter((r) => r.gaussian && !desired.has(r)).sort((a, b) => b.last - a.last);
    for (const old of cache.slice(3)) {
      old.group.remove(old.gaussian);
      old.gaussian.dispose();
      old.gaussian = null;
      old.status = 'idle';
    }
  }
  function placeAround(viewAngle) {
    for (const rec of records) {
      // The forward side of this interval ends behind the opaque inner wall.
      const angle = nearestLap(rec.work.angle, viewAngle + 0.90);
      if (angle === rec.angle) continue;
      rec.angle = angle;
      placeWork(rec.group, angle, rec.work.center);
      rec.group.updateMatrixWorld(true);
    }
  }
  function prioritize(camera, focus) {
    const candidates = records
      .filter((r) => !r.work.panel)
      .map((r) => {
        const v = r.group.position.clone().project(camera);
        const distance = camera.position.distanceTo(r.group.position);
        const shown = v.z > 0 && v.z < 1 && Math.abs(v.x) < 1.45 && Math.abs(v.y) < 1.6;
        return {
          r,
          score:
            focus === r.work.id
              ? -100
              : shown && distance < 3.6
                ? distance + Math.abs(v.x) * 0.25
                : Infinity,
        };
      })
      .filter((x) => Number.isFinite(x.score))
      .sort((a, b) => a.score - b.score);
    desired = new Set(candidates.slice(0, simplify || camera.aspect < 0.86 ? 4 : 8).map((x) => x.r));
    for (const r of records) {
      if (r.card) r.card.visible = r.work.id !== focus;
      if (r.gaussian) {
        r.gaussian.visible = desired.has(r);
        r.relief.visible = !r.gaussian.visible;
      }
      if (desired.has(r)) r.last = ++serial;
    }
    schedule();
  }
  function visibleIntersection(hit) {
    const work = hit.object.userData.work,
      record = byId.get(work.id);
    if (hit.object.userData.isLabel) return hit.object.visible;
    if (!record.mask) return true;
    const uv = hit.uv;
    const px = Math.min(63, Math.max(0, Math.floor(uv.x * 64)));
    const py = Math.min(63, Math.max(0, Math.floor((1 - uv.y) * 64)));
    // Give thin protrusions and small works a modest picking tolerance.
    for (const dy of [-2, 0, 2])
      for (const dx of [-2, 0, 2]) {
        const x = Math.min(63, Math.max(0, px + dx)),
          y = Math.min(63, Math.max(0, py + dy));
        if (record.mask[(y * 64 + x) * 4 + 3] > 35) return true;
      }
    return false;
  }
  return { hits, byId, placeAround, prioritize, visibleIntersection, ready: Promise.allSettled(pendingSurfaces) };
}
