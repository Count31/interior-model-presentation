import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PropertyBinding } from 'three';

const [file, output, ...rest] = process.argv.slice(2);
assert(file && output && !rest.length, 'Usage: node merge_floors.mjs reviewed-levels.json new-output-dir');
assert(!fs.existsSync(output), 'Output directory must not already exist');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const config = read(file), cutHeight = config.cutHeight ?? 1.5;
assert(cutHeight === 1.5, 'cutHeight is fixed at 1.5 m');
assert(Array.isArray(config.levels) && config.levels.length >= 2, 'Provide at least two reviewed levels');

const JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
function parse(b) {
  assert(b.length >= 28 && b.toString('ascii', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length, 'Invalid GLB 2.0');
  const end = 20 + b.readUInt32LE(12);
  assert(!(end % 4) && end + 8 <= b.length && b.readUInt32LE(16) === JSON_CHUNK, 'Invalid GLB JSON chunk');
  assert(b.readUInt32LE(end + 4) === BIN_CHUNK && b.readUInt32LE(end) === b.length - end - 8 && !(b.length % 4), 'Expected one embedded GLB binary buffer');
  return [JSON.parse(b.toString('utf8', 20, end)), b.subarray(end + 8)];
}
function encode(g, bin) {
  const text = JSON.stringify(g);
  const json = Buffer.from(text + ' '.repeat((4 - Buffer.byteLength(text) % 4) % 4));
  const head = Buffer.alloc(20), chunk = Buffer.alloc(8);
  head.write('glTF');
  [2, 28 + json.length + bin.length, json.length, JSON_CHUNK].forEach((value, i) => head.writeUInt32LE(value, 4 + 4 * i));
  chunk.writeUInt32LE(bin.length); chunk.writeUInt32LE(BIN_CHUNK, 4);
  return Buffer.concat([head, json, chunk, bin]);
}
const gl = {asset:{version:'2.0',generator:'indoor merge_floors'}, scene:0, scenes:[{nodes:[]}], nodes:[], meshes:[], materials:[], accessors:[], bufferViews:[], buffers:[{byteLength:0}]};
const report = {schema:'model-import/v1', scale:1, cutHeight, levels:[], objects:Object.create(null), meshes:[], triangles:0, vertices:0, omittedCeilings:[], loaderWarnings:[]};
const wallSections = {levels:[]}, chunks = [], roots = new Set(), ids = new Set(), elevations = new Set(), names = new Set();
const vec3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
function triangles(g, mesh) {
  assert(mesh?.primitives?.length, 'Mesh has no primitives');
  return mesh.primitives.reduce((sum, p) => {
    const n = g.accessors[p.indices ?? p.attributes.POSITION]?.count;
    assert((p.mode ?? 4) === 4 && Number.isInteger(n) && n > 0 && n % 3 === 0, 'Expected triangle primitives');
    return sum + n / 3;
  }, 0);
}
for (const {id, name, floorY, dir} of config.levels) {
  assert(typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id) && typeof name === 'string' && name.trim() && Number.isFinite(floorY), 'Each level needs id, name and floorY');
  assert(!ids.has(id) && !elevations.has(floorY), `Duplicate level ID or elevation: ${id}`);
  assert(typeof dir === 'string' && dir.trim() && !path.isAbsolute(dir) && !/^[a-z]:/i.test(dir), `${id}: dir must be relative to config`);
  const root = fs.realpathSync(path.resolve(path.dirname(file), dir));
  assert(!roots.has(root), `${id}: staged directory already used`);
  ids.add(id); elevations.add(floorY); roots.add(root);
  const imported = read(path.join(root, 'source/model-import.json'));
  const cut = read(path.join(root, 'source/wall-sections.json'));
  assert(imported.schema === 'model-import/v1' && !imported.levels && Number.isFinite(imported.scale) && imported.scale > 0 && vec3(imported.offset), `${id}: expected single-floor import report with measured scale and offset`);
  assert(!cut.levels && Number.isFinite(cut.height) && Math.abs(cut.height - (floorY + cutHeight)) < 1e-6 && Array.isArray(cut.sections), `${id}: staged cut height must equal floorY + cutHeight; align at import`);
  const bytes = fs.readFileSync(path.join(root, 'data/model.glb'));
  const [g, bin] = parse(bytes);
  // shortcut: the importer emits flat, texture-free triangle meshes; reject other GLB features until needed.
  assert(Object.keys(g).every(k => Object.hasOwn(gl,k)) && g.buffers?.length === 1 && !g.buffers[0].uri && Number.isSafeInteger(g.buffers[0].byteLength) && bin.length - g.buffers[0].byteLength >= 0 && bin.length - g.buffers[0].byteLength < 4, `${id}: unsupported importer GLB`);
  const sceneNodes = g.scenes[g.scene ?? 0]?.nodes;
  assert(sceneNodes?.length === g.nodes.length && new Set(sceneNodes).size === g.nodes.length && sceneNodes.every((n,i) => n === i) && g.nodes.length === g.meshes.length, `${id}: expected one flat mesh per node`);
  assert(Array.isArray(imported.meshes) && imported.objects && imported.meshes.length === g.nodes.length && Object.keys(imported.objects).length === g.nodes.length, `${id}: import report mesh count mismatch`);
  const records = new Map(imported.meshes.map(m=>[m.name,m]));
  assert(records.size === imported.meshes.length, `${id}: duplicate report names`);
  const localNames = new Map(), usedMeshes = new Set(), materials = g.materials ?? [];
  const ni = gl.nodes.length, mi = gl.meshes.length, ai = gl.accessors.length, vi = gl.bufferViews.length, mati = gl.materials.length, bi = gl.buffers[0].byteLength;
  const index = (n, array, offset) => {
    assert(Number.isInteger(n) && n >= 0 && n < array.length, `${id}: invalid GLB index ${n}`);
    return n + offset;
  };
  let count = 0, vertices = 0;
  for (const n of g.nodes) {
    const row = records.get(n.name), metadata = Object.hasOwn(imported.objects,n.name) && imported.objects[n.name];
    assert(typeof n.name === 'string' && n.name && row && metadata && row.kind === metadata.kind && typeof metadata.kind === 'string' && !localNames.has(n.name), `${id}: node/report name or kind mismatch: ${n.name}`);
    assert(!n.children && !n.skin && !n.extensions && !usedMeshes.has(n.mesh), `${id}: unsupported hierarchy or repeated mesh`);
    const faces = triangles(g,g.meshes[n.mesh]);
    assert(row.triangles === faces, `${id}: triangle count mismatch: ${n.name}`);
    count += faces;
    vertices += [...new Set(g.meshes[n.mesh].primitives.map(p=>p.attributes.POSITION))].reduce((sum, k)=>sum+g.accessors[k].count,0);
    usedMeshes.add(n.mesh);
    const stem = PropertyBinding.sanitizeNodeName(`${id}-${n.name}`);
    let next = stem, serial = 1;
    while (names.has(next)) next = `${stem}_${serial++}`;
    names.add(next); localNames.set(n.name,next);
    gl.nodes.push({...n, name:next, mesh:index(n.mesh,g.meshes,mi), extras:{...n.extras, kind:metadata.kind, levelId:id}});
    report.objects[next] = {...metadata, levelId:id};
    report.meshes.push({...row, name:next, originalName:n.name, levelId:id});
  }
  assert(count && imported.triangles === count, `${id}: floor triangle total mismatch`);
  gl.scenes[0].nodes.push(...sceneNodes.map(n=>n+ni));
  for (const v of g.bufferViews) {
    const start = v.byteOffset ?? 0;
    assert(v.buffer === 0 && !v.extensions && Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(v.byteLength) && v.byteLength > 0 && start + v.byteLength <= g.buffers[0].byteLength, `${id}: invalid buffer view`);
    gl.bufferViews.push({...v, byteOffset:bi+start});
  }
  for (const a of g.accessors) {
    assert(!a.sparse && !a.extensions, `${id}: unsupported accessor`);
    gl.accessors.push({...a, bufferView:index(a.bufferView,g.bufferViews,vi)});
  }
  for (const material of materials) {
    assert(!material.extensions && !material.normalTexture && !material.occlusionTexture && !material.emissiveTexture && !material.pbrMetallicRoughness?.baseColorTexture && !material.pbrMetallicRoughness?.metallicRoughnessTexture, `${id}: unsupported material`);
    gl.materials.push(material);
  }
  for (const mesh of g.meshes) {
    assert(!mesh.extensions && !mesh.weights, `${id}: unsupported mesh`);
    gl.meshes.push({...mesh, primitives:mesh.primitives.map(p=>{
      assert(!p.targets && !p.extensions, `${id}: unsupported primitive`);
      return {...p, attributes:Object.fromEntries(Object.entries(p.attributes).map(([k,v])=>[k,index(v,g.accessors,ai)])),
        ...(p.indices!==undefined && {indices:index(p.indices,g.accessors,ai)}), ...(p.material!==undefined && {material:index(p.material,materials,mati)})};
    })});
  }
  const seen = new Set();
  const sections = cut.sections.map(s=>{
    const mapped=localNames.get(s.name);
    assert(mapped && !seen.has(mapped) && Array.isArray(s.segments) && s.segments.every(p=>Array.isArray(p)&&p.length===4&&p.every(Number.isFinite)), `${id}: invalid section: ${s.name}`);
    seen.add(mapped);
    return {...s, name:mapped, levelId:id};
  });
  wallSections.levels.push({id,height:cut.height,sections});
  report.levels.push({id,name,floorY,scale:imported.scale,offset:imported.offset,inputFile:imported.inputFile,inputSha256:imported.inputSha256,height:cut.height,meshCount:g.nodes.length,triangles:count});
  report.triangles += count; report.vertices += vertices;
  report.omittedCeilings.push(...(imported.omittedCeilings ?? []).map(n=>`${id}-${n}`));
  report.loaderWarnings.push(...(imported.loaderWarnings ?? []).map(w=>`${id}: ${w}`));
  chunks.push(bin);gl.buffers[0].byteLength += bin.length;
}
const bytes = encode(gl,Buffer.concat(chunks));
const [verified] = parse(bytes);
assert.equal(verified.nodes.length,report.meshes.length);
assert.equal(verified.meshes.length,names.size);
assert.equal(verified.meshes.reduce((sum,m)=>sum+triangles(verified,m),0),report.triangles);
for (const [i,n] of verified.nodes.entries()) {
  const m = report.meshes[i];
  assert(n.name === m.name && n.extras.levelId === m.levelId && report.objects[m.name].levelId === m.levelId && triangles(verified,verified.meshes[n.mesh]) === m.triangles, `Merged GLB mismatch: ${n.name}`);
}
report.inputSha256 = crypto.createHash('sha256').update(JSON.stringify(report.levels.map(l=>l.inputSha256))).digest('hex');
report.modelBytes = bytes.length;
fs.mkdirSync(output);
fs.mkdirSync(path.join(output,'data'));fs.mkdirSync(path.join(output,'source'));
fs.writeFileSync(path.join(output,'data/model.glb'),bytes);
for (const [name,value] of Object.entries({'model-import':report,'wall-sections':wallSections})) fs.writeFileSync(path.join(output,'source',`${name}.json`),JSON.stringify(value,null,2)+'\n');
console.log(JSON.stringify({levels:report.levels.length,meshes:report.meshes.length,triangles:report.triangles,modelBytes:bytes.length}));
