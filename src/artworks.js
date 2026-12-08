import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadMountedModel, releaseModel } from './tripo.js';
import { loadWalkSurface } from './walk-surface.js';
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

export function installWorks(scene, works, murals, renderer, onChange) {
  const loader = new THREE.TextureLoader(),
    gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const records = [],
    hits = [],
    byId = new Map();
  const simplify = renderer.capabilities.getMaxAnisotropy() < 4;
  const textureLimit = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const pendingSurfaces = [];
  let detailRecord = null;
  let serial = 0,
    busy = 0,
    desired = new Set(),
    sparkStart = null,
    spark = null;
  function syncSurfaces() {
    for (const rec of records) {
      if (!rec.gaussian) continue;
      // Loading the SPZ finishes before its first sorted frame is on the GPU.
      const drawn = rec.gaussian.visible && spark.activeSplats > 0 &&
        spark.display.mapping.some(entry => entry.node === rec.gaussian && entry.count > 0);
      rec.relief.visible = !drawn;
    }
  }
  const useSpark = async () => {
    if (!sparkStart)
      sparkStart = import('@sparkjsdev/spark').then((mod) => {
        spark = new mod.SparkRenderer({
          renderer,
          enableLod: false,
          onDirty: () => {
            if (spark) syncSurfaces();
            onChange();
          },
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
    const pivot = new THREE.Group(), artwork = new THREE.Group();
    pivot.name = 'Inspection pivot ' + work.id;
    pivot.position.z = lift + d / 2;
    artwork.position.z = -pivot.position.z;
    group.add(pivot);
    pivot.add(artwork);
    artwork.add(relief);
    const record = { work, group, pivot, artwork, relief, lift, angle: work.angle, status: 'idle', last: 0, mask: null };
    records.push(record);
    byId.set(work.id, record);
    const pick = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.012, h + 0.015),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    pick.position.z = lift + d * 0.63;
    pick.visible = false;
    pick.userData.work = work;
    artwork.add(pick);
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
      record.drop = drop;
      drop.renderOrder = 1;
      group.add(drop);
      if (record.walkModel) {
        tex.dispose();
        onChange();
        return;
      }
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.28, side: THREE.DoubleSide }),
      );
      face.position.z = lift + d * 0.53;
      relief.add(face);
      onChange();
      if (work.tripo) {
        record.photoPreview = face;
        return;
      }
      if (work.panel) {
        gltfLoader
          .loadAsync(work.model)
          .then((gltf) => {
            gltf.scene.traverse(part => {
              const map = part.material?.map;
              if (map) map.anisotropy = textureLimit;
            });
            gltf.scene.position.z = lift;
            artwork.add(gltf.scene);
            relief.visible = false;
            onChange();
          })
          .catch(() => {});
      } else {
        loadWalkSurface(work, tex).then(mesh => {
          mesh.position.z = lift;
          relief.remove(face);
          face.geometry.dispose();
          face.material.dispose();
          relief.add(mesh);
          onChange();
        }).catch(error => console.warn('Photographic preview', work.id, error));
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
          rec.artwork.add(mesh);
          rec.status = 'ready';
          mesh.visible = desired.has(rec);
          syncSurfaces();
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
      old.gaussian.removeFromParent();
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
  const cameraPoint = new THREE.Vector3();
  let walkQueue = [], pendingWalkModels = 0;
  function loadVisibleModels() {
    while (pendingWalkModels < 2 && walkQueue.length) {
      const { rec } = walkQueue.shift();
      if (rec.walkStatus) continue;
      pendingWalkModels++;
      rec.walkStatus = 'loading';
      loadMountedModel(gltfLoader, rec.work.tripo.walk, rec.work, textureLimit).then(mesh => {
        mesh.position.z = rec.lift;
        rec.walkModel = mesh;
        rec.artwork.add(mesh);
        mesh.visible = !rec.detailModel;
        rec.relief.visible = false;
        const preview = rec.photoPreview;
        if (preview) {
          preview.removeFromParent();
          preview.material.map.dispose();
          preview.material.dispose();
          preview.geometry.dispose();
          rec.photoPreview = null;
        }
        rec.walkStatus = 'ready';
        onChange();
      }).catch(error => {
        rec.walkStatus = 'unavailable';
        console.warn('Sculpture preview', rec.work.id, error);
      }).finally(() => {
        pendingWalkModels--;
        loadVisibleModels();
      });
    }
  }
  function focusTripo(rec) {
    if (rec === detailRecord) return;
    if (detailRecord?.detailModel) {
      releaseModel(detailRecord.detailModel);
      detailRecord.detailModel = null;
      if (detailRecord.walkModel) detailRecord.walkModel.visible = true;
      else detailRecord.relief.visible = true;
    }
    detailRecord = rec;
    if (!rec || rec.detailLoading) return;
    rec.detailLoading = true;
    loadMountedModel(gltfLoader, rec.work.tripo.detail, rec.work, textureLimit).then(mesh => {
      if (detailRecord !== rec) {
        releaseModel(mesh);
        return;
      }
      mesh.position.z = rec.lift;
      rec.artwork.add(mesh);
      rec.detailModel = mesh;
      if (rec.walkModel) rec.walkModel.visible = false;
      rec.relief.visible = false;
      onChange();
    }).catch(error => console.warn('Sculpture detail', rec.work.id, error))
      .finally(() => { rec.detailLoading = false; });
  }
  function prioritize(camera, focus) {
    const selected = byId.get(focus);
    focusTripo(selected?.work.tripo ? selected : null);
    const candidates = [];
    walkQueue = [];
    for (const rec of records) {
      if (rec.work.panel) continue;
      if (rec.work.id === focus && !rec.work.tripo) {
        candidates.push({ rec, size: Infinity });
        continue;
      }
      cameraPoint.copy(rec.group.position).applyMatrix4(camera.matrixWorldInverse);
      if (cameraPoint.z >= -camera.near) continue;
      const size = rec.work.height * camera.projectionMatrix.elements[5] / (-2 * cameraPoint.z);
      cameraPoint.applyMatrix4(camera.projectionMatrix);
      if (rec.work.tripo) {
        if (!rec.walkStatus && (rec === selected || (Math.abs(cameraPoint.x) < 1.8 && Math.abs(cameraPoint.y) < 1.6))) {
          walkQueue.push({ rec, size: rec === selected ? Infinity : size });
        }
        continue;
      }
      // A large work can need the original fine fibres even from across the room.
      // Use separate entry and exit thresholds to avoid flicker as the visitor turns.
      if (Math.abs(cameraPoint.x) < 1.15 && Math.abs(cameraPoint.y) < 1.15 &&
          size > (desired.has(rec) ? 0.21 : 0.27)) candidates.push({ rec, size });
    }
    walkQueue.sort((a, b) => b.size - a.size);
    loadVisibleModels();
    candidates.sort((a, b) => b.size - a.size);
    desired = new Set(candidates.slice(0, simplify ? 2 : 3).map(candidate => candidate.rec));
    for (const r of records) {
      if (r.card) r.card.visible = r.work.id !== focus;
      if (r.gaussian) {
        r.gaussian.visible = desired.has(r);
        if (!r.gaussian.visible) r.relief.visible = true;
      }
      if (desired.has(r)) r.last = ++serial;
    }
    if (spark) syncSurfaces();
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
