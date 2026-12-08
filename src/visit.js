import * as THREE from 'three';
import { makeArchitecture } from './architecture.js';
import { hangInOrder, nearestLap, walkPoint } from './layout.js';
import { installWorks } from './artworks.js';

const entrance = -0.28;
const clamp = THREE.MathUtils.clamp;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const blend = (speed, dt) => (reduced ? 1 : 1 - Math.exp(-speed * dt));
const up = new THREE.Vector3(0, 1, 0);

export function createVisit(canvas, catalogue, murals, { onOpen, onInspect, onStop, onHover, onReady, onLoss }) {
  const works = hangInOrder(catalogue);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: devicePixelRatio < 1.3,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0xedece6);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(54, 1, 0.025, 42);
  const solids = makeArchitecture(scene, new THREE.TextureLoader(), invalidate);
  const collection = installWorks(scene, works, murals, renderer, invalidate);
  const cast = new THREE.Raycaster(),
    pointerNDC = new THREE.Vector2();
  const eye = new THREE.Vector3(),
    target = new THREE.Vector3(),
    matrix = new THREE.Matrix4(),
    goalQ = new THREE.Quaternion();
  const pointer = { x: 0, y: 0 },
    smoothPointer = { x: 0, y: 0 },
    held = new Set();
  let walking = entrance, destination = walking;
  let focus = null,
    visible = true,
    paused = false,
    af = 0,
    last = 0,
    grip = null,
    dragged = false;
  const returning = new Set();
  const neutralRotation = new THREE.Quaternion(), localRotation = new THREE.Matrix4();
  let moveMode = false, offsetX = 0, offsetY = 0, zoom = 1, detach = 0;
  let orbitYaw = 0,
    orbitPitch = 0,
    lastPriority = -10,
    hover = null,
    originalWalk = null,
    first = true,
    ready = false,
    navIndex = null;
  let lastCursor = null,
    needsHover = false;

  function frameWork(work, inspectMode) {
    const { group, lift } = collection.byId.get(work.id);
    const { width: w, height: h, depth: d } = work;
    const rec = collection.byId.get(work.id);
    localRotation.makeRotationFromQuaternion(rec.pivot.quaternion);
    const m = localRotation.elements;
    const width = Math.abs(m[0])*w + Math.abs(m[4])*h + Math.abs(m[8])*d;
    const height = Math.abs(m[1])*w + Math.abs(m[5])*h + Math.abs(m[9])*d;
    const depth = Math.abs(m[2])*w + Math.abs(m[6])*h + Math.abs(m[10])*d;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distance = depth / 2 + Math.max(
      width / (2 * tan * camera.aspect * (inspectMode ? 0.84 : 0.78)),
      height / (2 * tan * (inspectMode ? 0.74 : 0.62)),
    );
    target.set(0, 0, inspectMode ? rec.pivot.position.z : lift + d / 2);
    eye.set(0, 0, inspectMode ? Math.max(depth / 2 + 0.10, distance * zoom) : distance).add(target);
    target.applyMatrix4(group.matrixWorld);
    eye.applyMatrix4(group.matrixWorld);
  }
  function positionInspection(dt) {
    const amount = blend(8, dt);
    for (const rec of returning) {
      const { pivot, work, lift } = rec, rest = lift + work.depth / 2;
      pivot.quaternion.slerp(neutralRotation, amount);
      pivot.position.x *= 1 - amount;
      pivot.position.y *= 1 - amount;
      pivot.position.z += (rest - pivot.position.z) * amount;
      if (Math.abs(pivot.position.z - rest) < 0.001 && pivot.quaternion.angleTo(neutralRotation) < 0.003 &&
          Math.hypot(pivot.position.x,pivot.position.y) < 0.001) {
        pivot.position.set(0,0,rest);
        pivot.quaternion.identity();
        returning.delete(rec);
      }
      if (rec.drop) {
        const contact = clamp(1 - (pivot.position.z - rest)/0.30, 0, 1);
        rec.drop.material.opacity = (work.panel ? 0.23 : 0.27) * contact * contact;
      }
    }
    if (!focus) return;
    const rec = collection.byId.get(focus.id);
    detach += (1 - detach) * amount;
    if (detach > .998) detach = 1;
    rec.pivot.rotation.set(orbitPitch, orbitYaw, 0, 'XYZ');
    localRotation.makeRotationFromQuaternion(rec.pivot.quaternion);
    const m = localRotation.elements;
    const halfDepth = (Math.abs(m[2])*focus.width + Math.abs(m[6])*focus.height + Math.abs(m[10])*focus.depth) / 2;
    // Keep the rear edge in front of the plaster, including when a tall relief tips forward.
    rec.pivot.position.set(offsetX,offsetY,rec.lift + Math.max(focus.depth/2 + 0.30*detach, halfDepth + 0.015*detach));
    if (rec.drop) rec.drop.material.opacity = (focus.panel ? 0.23 : 0.27) * (1-detach)**2;
  }
  function releaseFocus() {
    if (focus) returning.add(collection.byId.get(focus.id));
    orbitYaw = orbitPitch = offsetX = offsetY = detach = 0;
    zoom = 1;
    moveMode = false;
  }
  function walkGeometry() {
    walkPoint(walking, eye);
    walkPoint(walking + 0.003, target);
    const yaw = 0.115 - smoothPointer.x * (camera.aspect < 0.86 ? 0.12 : 0.18);
    target.sub(eye).normalize().applyAxisAngle(up, yaw);
    target.y = -0.025 - smoothPointer.y * 0.17;
    target.add(eye);
  }
  function resumeWalk() {
    if (navIndex === null) return;
    navIndex = null;
    onStop(null);
  }
  function invalidate() {
    if (visible && !paused && !af) af = requestAnimationFrame(render);
  }
  function render(time) {
    af = 0;
    if (!visible || paused) return;
    const dt = Math.min(0.055, Math.max(0.01, last ? (time - last) / 1000 : 1 / 60));
    last = time;
    const moving =
      (held.has('ArrowUp') || held.has('w') || held.has('z') ? 1 : 0) -
      (held.has('ArrowDown') || held.has('s') ? 1 : 0);
    if (moving && !focus) {
      destination += dt * moving * 0.37;
      resumeWalk();
    }
    walking += (destination - walking) * blend(5, dt);
    collection.placeAround(walking);
    smoothPointer.x += (pointer.x - smoothPointer.x) * blend(9, dt);
    smoothPointer.y += (pointer.y - smoothPointer.y) * blend(9, dt);
    positionInspection(dt);
    if (focus) frameWork(focus, true);
    else if (navIndex !== null) frameWork(works[navIndex], false);
    else walkGeometry();
    matrix.lookAt(eye, target, up);
    goalQ.setFromRotationMatrix(matrix);
    const amount = first ? 1 : blend(focus ? 8 : 13, dt);
    camera.position.lerp(eye, amount);
    camera.quaternion.slerp(goalQ, amount);
    camera.updateMatrixWorld();
    first = false;
    if (time - lastPriority > 160 || lastPriority < 0) {
      collection.prioritize(camera, focus?.id ?? works[navIndex]?.id);
      lastPriority = time;
    }
    renderer.render(scene, camera);
    if (ready && lastCursor && !grip && needsHover) {
      setHover(...lastCursor);
      needsHover = false;
    }
    const settled =
      Math.abs(destination - walking) < 0.00007 &&
      Math.abs(pointer.x - smoothPointer.x) + Math.abs(pointer.y - smoothPointer.y) < 0.0004 &&
      camera.position.distanceToSquared(eye) < 0.000001 &&
      camera.quaternion.angleTo(goalQ) < 0.0005;
    if (!settled || moving || returning.size || (focus && detach < 1)) invalidate();
  }
  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, innerWidth < 700 ? 1.6 : 1.75));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = camera.aspect < 0.86 ? 72 : 62;
    camera.updateProjectionMatrix();
    lastPriority = -10;
    invalidate();
  }
  function nearest() {
    const angle = destination + 0.68;
    const gap = w => Math.abs(nearestLap(w.angle, angle) - angle);
    return works.reduce((best, w) => gap(w) < gap(best) ? w : best, works[0]);
  }
  function step(direction) {
    if (focus) {
      inspect(works[(works.indexOf(focus) + direction + works.length) % works.length]);
      return;
    }
    const reference = navIndex === null ? destination + 0.68 : destination;
    const index = navIndex ?? works.indexOf(nearest());
    navIndex = (index + direction + works.length) % works.length;
    const work = works[navIndex];
    destination = nearestLap(work.angle, reference);
    onStop(work);
    pointer.x = 0;
    pointer.y = 0;
    clearHover();
    invalidate();
  }
  function inspect(item) {
    const work = collection.byId.get(item.id).work;
    if (!focus) {
      originalWalk = { walking, destination, navIndex };
      first = true;
    }
    walking = destination = collection.byId.get(work.id).angle;
    releaseFocus();
    focus = work;
    returning.delete(collection.byId.get(work.id));
    pointer.x = pointer.y = 0;
    held.clear();
    lastPriority = -10;
    canvas.dataset.inspected = work.id;
    clearHover();
    onInspect(work);
    invalidate();
  }
  function leave() {
    if (!focus) return;
    releaseFocus();
    focus = null;
    if (originalWalk) {
      ({ walking, destination, navIndex } = originalWalk);
      first = true;
      originalWalk = null;
    }
    pointer.x = pointer.y = 0;
    delete canvas.dataset.inspected;
    lastPriority = -10;
    onInspect(null);
    invalidate();
  }
  function home() {
    leave();
    walking = destination = entrance;
    pointer.x = pointer.y = 0;
    resumeWalk();
    first = true;
    lastPriority = -10;
    invalidate();
  }
  function selectCurrent() {
    onOpen(focus ?? works[navIndex] ?? hover ?? nearest());
  }
  function pick(x, y) {
    const rect = canvas.getBoundingClientRect();
    pointerNDC.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    cast.setFromCamera(pointerNDC, camera);
    if (focus) {
      const rec = collection.byId.get(focus.id);
      const model = rec.detailModel ?? rec.walkModel;
      if (model) return cast.intersectObject(model, true).length ? focus : null;
    }
    const hits = cast.intersectObjects(collection.hits, false);
    if (!hits.length) return null;
    const wall = cast.intersectObjects(solids, false)[0];
    for (const hit of hits) {
      if ((wall && hit.distance > wall.distance + 0.004) || hit.distance > 9) break;
      if (collection.visibleIntersection(hit)) return hit.object.userData.work;
    }
    return null;
  }
  function clearHover() {
    hover = null;
    canvas.style.cursor = focus ? 'grab' : '';
    onHover(null);
  }
  function setHover(x, y) {
    if (focus || !ready || grip) {
      clearHover();
      return;
    }
    hover = pick(x, y);
    canvas.style.cursor = hover ? 'pointer' : 'grab';
    onHover(hover, x, y);
  }
  function pan(delta) {
    destination = walking + clamp(destination - walking + delta, -0.27, 0.27);
    resumeWalk();
    invalidate();
  }
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      let d = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (event.deltaMode === 1) d *= 16;
      if (event.deltaMode === 2) d *= canvas.clientHeight;
      if (focus) {
        zoom = clamp(zoom * Math.exp(clamp(d,-180,180)*0.0015), 0.55, 1.35);
        invalidate();
      } else {
        pan(clamp(d, -160, 160) * 0.00043);
        clearHover();
        needsHover = true;
      }
    },
    { passive: false },
  );
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || grip) return;
    canvas.focus({ preventScroll: true });
    grip = { work: pick(e.clientX, e.clientY), id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY };
    dragged = false;
    canvas.setPointerCapture(e.pointerId);
    clearHover();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (grip && grip.id === e.pointerId) {
      const dx = e.clientX - grip.lastX,
        dy = e.clientY - grip.lastY;
      if (Math.hypot(e.clientX - grip.x, e.clientY - grip.y) > 5) dragged = true;
      if (dragged) {
        canvas.style.cursor = 'grabbing';
        if (focus) {
          if (moveMode || e.shiftKey) {
            const units = Math.max(focus.height,focus.width/camera.aspect) * zoom / canvas.clientHeight;
            offsetX = clamp(offsetX + dx*units, -units*canvas.clientWidth*.35, units*canvas.clientWidth*.35);
            offsetY = clamp(offsetY - dy*units, -units*canvas.clientHeight*.32, units*canvas.clientHeight*.32);
          } else {
            orbitYaw += dx * 0.009;
            orbitPitch -= dy * 0.009;
          }
          invalidate();
        } else pan(-(Math.abs(dx) > Math.abs(dy) ? dx : dy) * 0.0014);
      }
      grip.lastX = e.clientX;
      grip.lastY = e.clientY;
      return;
    }
    if (e.pointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    pointer.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    pointer.y = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
    lastCursor = [e.clientX, e.clientY];
    needsHover = true;
    invalidate();
  });
  function endPointer(e, open) {
    if (!grip || grip.id !== e.pointerId) return;
    const pressedWork = grip.work;
    grip = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (open && !dragged) {
      if (pressedWork) onOpen(pressedWork);
      else if (focus) leave();
    }
    if (e.pointerType === 'touch') clearHover();
    else if (lastCursor) setHover(...lastCursor);
  }
  canvas.addEventListener('pointerup', (e) => endPointer(e, true));
  canvas.addEventListener('pointercancel', (e) => endPointer(e, false));
  canvas.addEventListener('lostpointercapture', (e) => {
    if (grip?.id === e.pointerId) grip = null;
  });
  canvas.addEventListener('pointerleave', () => {
    if (!grip) {
      lastCursor = null;
      clearHover();
    }
  });
  window.addEventListener('blur', () => {
    held.clear();
    grip = null;
  });
  window.addEventListener('keydown', (e) => {
    if (
      !visible ||
      paused ||
      document.activeElement instanceof HTMLInputElement ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['ArrowUp', 'ArrowDown', 'w', 'z', 's'].includes(k)) {
      e.preventDefault();
      if (focus) {
        if (!e.repeat) orbitPitch += (k === 'ArrowUp' ? 1 : -1) * 0.13;
      } else held.add(k);
      invalidate();
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      if (focus && e.shiftKey) {
        orbitYaw += (k === 'ArrowRight' ? 1 : -1) * 0.13;
        invalidate();
      } else if (!e.repeat) step(k === 'ArrowRight' ? 1 : -1);
    } else if (
      k === 'Enter' &&
      (document.activeElement === canvas || document.activeElement === document.body)
    ) {
      e.preventDefault();
      selectCurrent();
    } else if (k === 'Escape' && focus) {
      e.preventDefault();
      leave();
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    visible = false;
    held.clear();
    onLoss();
  });
  new ResizeObserver(resize).observe(canvas);
  scene.updateMatrixWorld(true);
  resize();
  invalidate();
  collection.ready.then(() => {
    ready = true;
    invalidate();
    onReady();
  });
  return {
    step,
    home,
    inspect,
    leave,
    selectCurrent,
    setMoveMode(value) { moveMode = value; },
    setVisible(v) {
      visible = v;
      held.clear();
      clearHover();
      if (v) {
        resize();
        invalidate();
      }
    },
    pause(v) {
      paused = v;
      held.clear();
      clearHover();
      lastCursor = null;
      if (!v) {
        last = 0;
        invalidate();
      }
    },
  };
}
