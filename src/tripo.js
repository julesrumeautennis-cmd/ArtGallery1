import * as THREE from 'three';

// Tripo exports use a bottom-centred pivot and arbitrary units. The gallery
// mounts a relief by its back face and centres it horizontally at eye level.
export async function loadMountedModel(loader, url, work, anisotropy) {
  const { scene } = await loader.loadAsync(url);
  const facing = new THREE.Group();
  facing.rotation.y = THREE.MathUtils.degToRad(work.tripo.yawDegrees ?? 0);
  facing.add(scene);
  const bounds = new THREE.Box3().setFromObject(facing, true);
  const size = bounds.getSize(new THREE.Vector3());
  const centre = bounds.getCenter(new THREE.Vector3());
  if (Math.min(size.x, size.y, size.z) <= 0 || bounds.isEmpty()) {
    throw new Error('Empty sculpture ' + work.id);
  }
  facing.position.sub(new THREE.Vector3(centre.x, centre.y, bounds.min.z));
  scene.traverse(part => {
    for (const material of [part.material].flat()) {
      if (material?.map) material.map.anisotropy = anisotropy;
    }
  });
  const mount = new THREE.Group();
  mount.name = 'Tripo ' + work.id;
  mount.scale.set(work.width / size.x, work.height / size.y, work.depth / size.z);
  mount.add(facing);
  return mount;
}

export function releaseModel(model) {
  const textures = new Set(), materials = new Set(), geometries = new Set();
  model.traverse(part => {
    if (!part.isMesh) return;
    geometries.add(part.geometry);
    for (const material of [part.material].flat()) {
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const item of [...textures, ...materials, ...geometries]) item.dispose();
  for (const texture of textures) texture.image?.close?.();
  model.removeFromParent();
}
