import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

const build = new URL('../dist/', import.meta.url);
const read = (path) => readFileSync(new URL(path.replace(/^\//, ''), build));
const catalogue = JSON.parse(read('catalogue.json'));
const models = JSON.parse(read('models/manifests.json'));
const installation = JSON.parse(read('installation/manifest.json'));
const photoIds = new Set(catalogue.photographs.map((photo) => photo.id));

function checkWebP(path) {
  const image = read(path);
  assert.equal(image.toString('ascii', 0, 4), 'RIFF', path);
  assert.equal(image.toString('ascii', 8, 12), 'WEBP', path);
  assert.equal(image.readUInt32LE(4) + 8, image.length, path);
}

test('each photograph has a full view, a thumbnail and the zoom image used by the viewer', () => {
  assert.ok(photoIds.size > 0);
  assert.equal(photoIds.size, catalogue.photographs.length);
  for (const id of photoIds) {
    checkWebP('photos/' + id + '.webp');
    checkWebP('photos/thumbnails/' + id + '.webp');
    // Panel group 30 uses its full view at all scales. View 31 repeats view 01.
    if (id !== '30') checkWebP('photos/zoom/' + (id === '31' ? '01' : id) + '.webp');
  }
});

test('documented works have English captions, valid photo references and complete 3D assets', () => {
  const ids = catalogue.works.map((work) => work.id);
  assert.ok(ids.length > 0);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...ids].sort(), Object.keys(models).sort());
  for (const work of catalogue.works) {
    assert.equal(work.title + ' (' + work.subtitle + ')', work.english, work.id);
    assert.ok(work.originalTitle && work.alt, work.id);
    for (const id of [work.id, ...work.views]) assert.ok(photoIds.has(id), id);
    checkWebP('surfaces/' + work.id + '.webp');
    const depth = read('models/depth/' + work.id + '.png');
    assert.equal(depth.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', work.id);
    const surface = gunzipSync(read('models/walk/' + work.id + '.gz'));
    const samples = surface.readUInt32LE(0);
    assert.ok(samples > 0 && samples <= models[work.id].splatCount, work.id);
    assert.ok(surface.readFloatLE(4) > 0, work.id);
    assert.equal(surface.length, 8 + 13 * samples, work.id);
    const splat = gunzipSync(read('models/' + work.id + '.spz'));
    assert.equal(splat.toString('ascii', 0, 4), 'NGSP', work.id);
    assert.ok(models[work.id].splatCount > 0, work.id);
    assert.equal(splat.readUInt32LE(8), models[work.id].splatCount, work.id);
  }
});

test('animal panels and murals resolve to the correct models, textures and artworks', () => {
  const ids = new Set(catalogue.works.map((work) => work.id));
  assert.ok(installation.panels.length > 0);
  for (const panel of installation.panels) {
    assert.ok(!ids.has(panel.id), panel.id);
    ids.add(panel.id);
    assert.ok(panel.titleEn, panel.id);
    checkWebP(panel.photo);
    const glb = read(panel.model);
    assert.equal(glb.toString('ascii', 0, 4), 'glTF', panel.id);
    assert.equal(glb.readUInt32LE(4), 2, panel.id);
    assert.equal(glb.readUInt32LE(8), glb.length, panel.id);
    for (const view of panel.sourceViews) assert.ok(photoIds.has(String(view).padStart(2, '0')));
  }
  for (const mural of installation.murals) {
    assert.ok(ids.has(mural.anchor), mural.anchor);
    checkWebP(mural.texture);
  }
});

test('Tripo walk and detail models contain geometry and embedded PBR textures', () => {
  for (const [id, { tripo }] of Object.entries(models)) {
    assert.ok(tripo?.walk && tripo.detail, id);
    assert.notEqual(tripo.walk, tripo.detail, id);
    for (const path of [tripo.walk, tripo.detail]) {
      const glb = read(path);
      assert.equal(glb.toString('ascii', 0, 4), 'glTF', path);
      assert.equal(glb.readUInt32LE(8), glb.length, path);
      const model = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
      const material = model.materials[model.meshes[0].primitives[0].material];
      assert.ok(material.pbrMetallicRoughness.baseColorTexture, path);
      assert.ok(material.normalTexture, path);
      assert.ok(material.pbrMetallicRoughness.metallicRoughnessTexture, path);
      assert.ok(model.images.every(image => Number.isInteger(image.bufferView)), path);
    }
  }
});
