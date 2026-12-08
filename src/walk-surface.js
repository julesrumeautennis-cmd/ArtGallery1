import * as THREE from 'three';

// Opaque, depth-tested surface elements share the original Gaussian model's
// coordinates. They need no worker or view-dependent sorting while walking.
export async function loadWalkSurface(work, photo) {
  const response = await fetch('./models/walk/' + work.id + '.gz');
  if (!response.ok) throw new Error('Surface ' + work.id + ': ' + response.status);
  let bytes = await response.arrayBuffer();
  if (new Uint8Array(bytes)[0] === 31 && new Uint8Array(bytes)[1] === 139) {
    if (typeof DecompressionStream !== 'undefined') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = await new Response(stream).arrayBuffer();
    } else {
      const { gunzipSync } = await import('three/addons/libs/fflate.module.js');
      bytes = gunzipSync(new Uint8Array(bytes)).slice().buffer;
    }
  }
  const header = new DataView(bytes);
  const count = header.getUint32(0, true), radius = header.getFloat32(4, true);
  if (!count || bytes.byteLength !== 8 + count * 13) throw new Error('Invalid surface ' + work.id);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('centre', new THREE.InstancedBufferAttribute(new Int16Array(bytes, 8, count*3), 3));
  geometry.setAttribute('direction', new THREE.InstancedBufferAttribute(new Int8Array(bytes, 8 + count*6, count*3), 3, true));
  geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Uint8Array(bytes, 8 + count*9, count*4), 4, true));
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, work.depth / work.height / 2),
    Math.hypot(work.width / work.height, 1, work.depth / work.height) / 2 + radius);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { photo: { value: photo }, radius: { value: radius }, aspect: { value: work.width / work.height } },
    vertexShader: `
      attribute vec3 centre, direction;
      attribute vec4 tint;
      uniform float radius, aspect;
      varying vec2 disk, photoUV;
      varying vec4 pigment;
      void main() {
        vec3 n = normalize(direction);
        vec3 t = normalize(cross(n, abs(n.z) < .9 ? vec3(0.,0.,1.) : vec3(0.,1.,0.)));
        disk = position.xy;
        vec3 p = centre / 16384. + radius * (t * disk.x + cross(n,t) * disk.y);
        photoUV = vec2(p.x / aspect, p.y) + .5;
        vec3 linear = mix(tint.rgb / 12.92, pow((tint.rgb + .055) / 1.055, vec3(2.4)), step(.04045, tint.rgb));
        pigment = vec4(linear, tint.a);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `
      uniform sampler2D photo;
      varying vec2 disk, photoUV;
      varying vec4 pigment;
      void main() {
        float r = dot(disk,disk);
        if (r > 1.) discard;
        vec4 grain = texture2D(photo, photoUV);
        gl_FragColor = vec4(mix(pigment.rgb, grain.rgb, pigment.a * grain.a), 1.);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.scale.setScalar(work.height);
  return mesh;
}
