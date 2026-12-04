import * as THREE from 'three';
import { makeArchitecture, RADIUS } from './architecture.js';
import { installWorks } from './artworks.js';

const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const clamp = THREE.MathUtils.clamp;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const blend = (speed, dt) => (reduced ? 1 : 1 - Math.exp(-speed * dt));
const up = new THREE.Vector3(0, 1, 0);

export function createVisit(canvas, works, murals, { onOpen, onInspect, onHover, onReady, onLoss }) {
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
  const solids = makeArchitecture(scene, works, new THREE.TextureLoader(), invalidate);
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
  let walking = -0.44,
    destination = walking,
    lookHeight = 1.42,
    desiredLookHeight = lookHeight;
  let focus = null,
    visible = true,
    paused = false,
    af = 0,
    last = 0,
    grip = null,
    dragged = false;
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

  function ahead() {
    return camera.aspect < 0.86 ? 0.89 : 0.965;
  }
  function closeGeometry(work) {
    const group = collection.byId.get(work.id).group;
    const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const distance = Math.max(
      0.39,
      work.height / (2 * halfFov * 0.65),
      work.width / (2 * halfFov * camera.aspect * 0.74),
    );
    const yaw = clamp(orbitYaw + smoothPointer.x * 0.29, -1.12, 1.12);
    const pitch = clamp(orbitPitch - smoothPointer.y * 0.12, -0.33, 0.33);
    target.set(0, 0, work.depth * 0.44).applyMatrix4(group.matrixWorld);
    eye
      .set(
        Math.sin(yaw) * distance * Math.cos(pitch),
        Math.sin(pitch) * distance,
        work.depth * 0.56 + Math.cos(yaw) * distance * Math.cos(pitch),
      )
      .applyMatrix4(group.matrixWorld);
  }
  function walkGeometry() {
    const a = walking,
      rail = RADIUS - (camera.aspect < 0.86 ? 1.55 : 1.46),
      center = a + ahead();
    eye.set(rail * Math.cos(a), 1.51, -rail * Math.sin(a));
    target.set(RADIUS * Math.cos(center), lookHeight, -RADIUS * Math.sin(center));
    if (navIndex !== null) {
      const stop = collection.byId.get(works[navIndex].id).group.position;
      target.x = stop.x;
      target.z = stop.z;
    }
    target.sub(eye).applyAxisAngle(up, -smoothPointer.x * (camera.aspect < 0.86 ? 0.2 : 0.35));
    target.y -= smoothPointer.y * 0.24 * target.length();
    target.add(eye);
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
      destination += dt * moving * 0.59;
      navIndex = null;
      desiredLookHeight = 1.42;
    }
    walking += (destination - walking) * blend(9, dt);
    lookHeight += (desiredLookHeight - lookHeight) * blend(7, dt);
    smoothPointer.x += (pointer.x - smoothPointer.x) * blend(9, dt);
    smoothPointer.y += (pointer.y - smoothPointer.y) * blend(9, dt);
    if (focus) closeGeometry(focus);
    else walkGeometry();
    matrix.lookAt(eye, target, up);
    goalQ.setFromRotationMatrix(matrix);
    const amount = first ? 1 : blend(focus ? 8 : 13, dt);
    camera.position.lerp(eye, amount);
    camera.quaternion.slerp(goalQ, amount);
    camera.updateMatrixWorld();
    first = false;
    if (time - lastPriority > 160 || lastPriority < 0) {
      collection.prioritize(camera, focus?.id);
      lastPriority = time;
    }
    renderer.render(scene, camera);
    if (ready && lastCursor && !grip && needsHover) {
      setHover(...lastCursor);
      needsHover = false;
    }
    const settled =
      Math.abs(destination - walking) < 0.00007 &&
      Math.abs(desiredLookHeight - lookHeight) < 0.0004 &&
      Math.abs(pointer.x - smoothPointer.x) + Math.abs(pointer.y - smoothPointer.y) < 0.0004 &&
      camera.position.distanceToSquared(eye) < 0.000001 &&
      camera.quaternion.angleTo(goalQ) < 0.0005;
    if (!settled || moving) invalidate();
  }
  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, innerWidth < 700 ? 1.6 : 1.75));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = camera.aspect < 0.86 ? 64 : 54;
    camera.updateProjectionMatrix();
    lastPriority = -10;
    invalidate();
  }
  function nearest() {
    const angle = destination + ahead();
    return works.reduce(
      (best, w) => (Math.abs(wrap(w.angle - angle)) < Math.abs(wrap(best.angle - angle)) ? w : best),
      works[0],
    );
  }
  function step(direction) {
    if (focus) {
      inspect(works[(works.indexOf(focus) + direction + works.length) % works.length]);
      return;
    }
    const index = navIndex ?? works.indexOf(nearest());
    navIndex = (index + direction + works.length) % works.length;
    const work = works[navIndex];
    let viewingAngle = work.angle - Math.min(ahead(), 0.43);
    if (work.panel) {
      // Approach each face of the corner from the painted side of the panel.
      const group = collection.byId.get(work.id).group;
      const stand = new THREE.Vector3(0, 0, 1.18).applyMatrix4(group.matrixWorld);
      viewingAngle = Math.atan2(-stand.z, stand.x);
    }
    destination += wrap(viewingAngle - destination);
    desiredLookHeight = work.center;
    pointer.x = 0;
    pointer.y = 0;
    clearHover();
    invalidate();
  }
  function inspect(work) {
    if (!focus) originalWalk = { walking, destination, desiredLookHeight, navIndex };
    focus = work;
    orbitYaw = orbitPitch = 0;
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
    focus = null;
    orbitYaw = orbitPitch = 0;
    if (originalWalk) {
      ({ walking, destination, desiredLookHeight, navIndex } = originalWalk);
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
    walking = destination = -0.44;
    desiredLookHeight = lookHeight = 1.42;
    pointer.x = pointer.y = 0;
    navIndex = null;
    first = true;
    lastPriority = -10;
    invalidate();
  }
  function selectCurrent() {
    onOpen(focus ?? hover ?? (navIndex === null ? nearest() : works[navIndex]));
  }
  function pick(x, y) {
    const rect = canvas.getBoundingClientRect();
    pointerNDC.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    cast.setFromCamera(pointerNDC, camera);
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
    destination += delta;
    navIndex = null;
    desiredLookHeight = 1.42;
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
        orbitYaw = clamp(orbitYaw + d * 0.002, -1.12, 1.12);
        invalidate();
      } else {
        pan(clamp(d, -320, 320) * 0.00086);
        clearHover();
        needsHover = true;
      }
    },
    { passive: false },
  );
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || grip) return;
    canvas.focus({ preventScroll: true });
    grip = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY };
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
          orbitYaw = clamp(orbitYaw - dx * 0.008, -1.12, 1.12);
          orbitPitch = clamp(orbitPitch + dy * 0.004, -0.29, 0.29);
          invalidate();
        } else pan(-(Math.abs(dx) > Math.abs(dy) ? dx : dy) * 0.0024);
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
    grip = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (open && !dragged) {
      const work = pick(e.clientX, e.clientY);
      if (work) onOpen(work);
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
        if (!e.repeat) orbitPitch = clamp(orbitPitch + (k === 'ArrowUp' ? 1 : -1) * 0.08, -0.29, 0.29);
      } else held.add(k);
      invalidate();
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      if (!e.repeat) step(k === 'ArrowRight' ? 1 : -1);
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
