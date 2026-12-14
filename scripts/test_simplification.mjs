import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {SphereGeometry,Mesh,Group,MeshStandardMaterial} from 'three';
import {OBJExporter} from 'three/addons/exporters/OBJExporter.js';

// Run in a new scratch directory. Exercises the actual OBJ loader, exporter and GLB nodes.
assert(process.argv.length===3,'Usage: node scripts/test_simplification.mjs new-scratch-directory');
const root=path.resolve(process.argv[2]);
mkdirSync(root);
const at=f=>path.join(root,f);
const group=new Group(), objects={}, boxProxies=[];
function add(name,count,kind='furniture',box=false,material='fabric') {
  const geo=new SphereGeometry(1,40,28).toNonIndexed();
  for(const a of Object.keys(geo.attributes))geo.setAttribute(a,new geo.attributes[a].constructor(geo.attributes[a].array.slice(0,count*3*geo.attributes[a].itemSize),geo.attributes[a].itemSize));
  const mesh=new Mesh(geo,new MeshStandardMaterial());mesh.name=name;mesh.material.name=material;
  group.add(mesh);objects[name]={kind};if(box)boxProxies.push(name);
}
add('seat1499',1499);add('seat1500',1500);add('seat1501',1501);add('smallBox',1499,'furniture',true);
add('piece',2160,'window-frame',true);add('opaque',2160,'door');add('transparent',2160,'glass');
add('WindowFrame',2160,'furniture',true);add('门套',2160);add('piece2',2160,'furniture',true,'Glazing');
add('saved',2160,'furniture',true);objects.saved.keepGeometry=true;
add('cushion',2160,'furniture',true);
writeFileSync(at('sample.obj'),new OBJExporter().parse(group));
writeFileSync(at('import.json'),JSON.stringify({scale:1,objects,boxProxies,boxProxyMinTriangles:1000}));
const proc=spawnSync(process.execPath,[fileURLToPath(new URL('./import_model.mjs',import.meta.url)),at('sample.obj'),root,at('import.json')],{stdio:'inherit'});
assert.equal(proc.status,0,String(proc.error??'Import failed'));
const report=JSON.parse(readFileSync(at('source/model-import.json')));
const glb=readFileSync(at('data/model.glb')),g=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)));
assert.equal(report.boxProxyMinTriangles,1500);
assert.equal(report.meshes.length,group.children.length);
for(const row of report.meshes){
  const {name,triangles,sourceTriangles,proxy}=row;
  const node=g.nodes.find(n=>n.name===name);assert(node,name);
  assert.equal(g.meshes[node.mesh].primitives.reduce((t,p)=>t+g.accessors[p.indices??p.attributes.POSITION].count/3,0),triangles,name);
  assert.equal(sourceTriangles,group.getObjectByName(name).geometry.attributes.position.count/3,name);
  if(name==='seat1501'){assert.equal(proxy,'simplified');assert(triangles>0&&triangles<=100);}
  else if(name==='cushion'){assert.equal(proxy,'box');assert.equal(triangles,12);}
  else {assert.equal(proxy,undefined,name);assert.equal(triangles,sourceTriangles,name);}
}
console.log('PASS 1499/1500/1501, structural meshes, names, materials, keepGeometry, explicit boxes and GLB faces');
