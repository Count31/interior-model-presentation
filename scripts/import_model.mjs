import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {mergeGeometries,mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {pdfModel,pdfProject} from './pdf_model.mjs';
import {SIMPLIFY_THRESHOLD,structureHint,makeFurnitureBox,measureFurnitureBounds,simplifyFurniture,prepareFurnitureSimplifier,MAX_FURNITURE_TRIANGLES} from './simplify_furniture.mjs';

// Export geometry only: original textures are neither needed nor safe external dependencies.
THREE.TextureLoader.prototype.load=function(){return new THREE.Texture();};
globalThis.window={URL:globalThis.URL};
globalThis.FileReader=class{
 readAsArrayBuffer(blob){blob.arrayBuffer().then(v=>{this.result=v;this.onloadend?.();}).catch(e=>this.onerror?.(e));}
 readAsDataURL(blob){blob.arrayBuffer().then(v=>{this.result=`data:${blob.type};base64,${Buffer.from(v).toString('base64')}`;this.onloadend?.();}).catch(e=>this.onerror?.(e));}
};
const inspectOnly=process.argv[2]==='--inspect';
const [input,outDir,configPath]=process.argv.slice(inspectOnly?3:2);
assert(input&&outDir,'Usage: node import_model.mjs [--inspect] input.fbx|input.obj|white.json projectDir [import.json]');
const cfg=configPath?JSON.parse(fs.readFileSync(configPath,'utf8')):{};
const buf=fs.readFileSync(input);const inputHash=crypto.createHash('sha256').update(buf).digest('hex');
const pdf=path.extname(input).toLowerCase()==='.json'?JSON.parse(buf.toString('utf8').replace(/^\uFEFF/,'')):null;
const generated=pdf?pdfModel(pdf,cfg):null;
const floorY=cfg.floorY??0,cutHeight=cfg.cutHeight??1.5;
assert(Number.isFinite(floorY)&&cutHeight===1.5,'Invalid floorY or cutHeight (fixed at 1.5 m)');
const multi=cfg.levels!==undefined;
const levels=multi?cfg.levels:[{floorY}];
assert(!multi||(Array.isArray(levels)&&levels.length>=2),'levels must contain at least two floors');
const byLevel=new Map(),elevations=new Set();
for(const level of levels){
 assert(level&&Number.isFinite(level.floorY)&&(!multi||typeof level.id==='string'&&level.id.trim()&&typeof level.name==='string'&&level.name.trim())&&!byLevel.has(level.id)&&!elevations.has(level.floorY),'Each level needs a unique ID and elevation, and a name');
 elevations.add(level.floorY);byLevel.set(level.id,{...level,height:level.floorY+cutHeight,sections:[]});
}
function levelFor(id,name){
 const level=byLevel.get(multi?id:undefined);
 assert(level,`Missing or unknown levelId for ${name}: ${id??'(missing)'}`);
 return level;
}
const proxyThreshold=cfg.boxProxyMinTriangles===false?false:SIMPLIFY_THRESHOLD;
if(cfg.boxProxyMinTriangles!=null && cfg.boxProxyMinTriangles!==proxyThreshold)console.warn('Ignoring legacy boxProxyMinTriangles: fixed at >1500 per mesh');
const keep=new Set(cfg.keep??[]);
const requested=cfg.boxProxies??[];
if(!inspectOnly&&proxyThreshold!==false)await prepareFurnitureSimplifier();
assert(Array.isArray(requested)&&requested.every(name=>typeof name==='string'&&name.trim()),'boxProxies must be an array of exact mesh names');
const boxNames=new Set(requested),usedProxies=new Set();
assert(boxNames.size===requested.length,'Duplicate boxProxies mesh name');
const warnings=[];const warn=console.warn;console.warn=(...v)=>warnings.push(v.join(' '));
let raw;
try{if(generated)raw=generated;
else if(path.extname(input).toLowerCase()==='.fbx')raw=new FBXLoader().parse(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),'');
else if(path.extname(input).toLowerCase()==='.obj')raw=new OBJLoader().parse(buf.toString('utf8'));
else throw Error('Supported interchange inputs: FBX, OBJ, reviewed white.json. Convert other formats before importing.');}finally{console.warn=warn;}
raw.updateMatrixWorld(true);
const unitScale=cfg.scale??(raw.userData.unitScaleFactor!==undefined?raw.userData.unitScaleFactor*.01:undefined);
assert(Number.isFinite(unitScale)&&unitScale>0,'OBJ/unknown FBX units require an explicit scale');
const offset=cfg.offset||[0,0,0],world=new THREE.Matrix4().makeScale(unitScale,unitScale,unitScale);world.premultiply(new THREE.Matrix4().makeTranslation(...offset));
if(inspectOnly){
 const names=new Set(),meshes=[];
 raw.traverse(o=>{
  if(!o.isMesh)return;
  const base=o.name||'mesh';let name=base,j=1;while(names.has(name))name=`${base}_${j++}`;names.add(name);
  const positions=o.geometry.getAttribute('position');if(!positions?.count)return;
  const transform=new THREE.Matrix4().multiplyMatrices(world,o.matrixWorld);
  const bound=new THREE.Box3(),v=new THREE.Vector3();
  for(let i=0;i<positions.count;i++)bound.expandByPoint(v.fromBufferAttribute(positions,i).applyMatrix4(transform));
  const materials=(Array.isArray(o.material)?o.material:[o.material]).map(m=>m?.name??'');
  meshes.push({name,sourceName:o.name,...o.userData.spec,min:bound.min.toArray(),max:bound.max.toArray(),triangles:(o.geometry.index?.count??positions.count)/3,materials});
 });
 assert(meshes.length,'No mesh geometry found');
 const report=path.join(outDir,'source','model-inventory.json');fs.mkdirSync(path.dirname(report),{recursive:true});
 fs.writeFileSync(report,JSON.stringify({inputFile:path.basename(input),inputSha256:inputHash,scale:unitScale,offset,meshes,loaderWarnings:[...new Set(warnings)]},null,2)+'\n');
 console.log(JSON.stringify({report,meshes:meshes.length,triangles:meshes.reduce((n,m)=>n+m.triangles,0),scale:unitScale}));
 process.exit(0);
}
const scene=new THREE.Scene(),objects={},inventory=[],omittedCeilings=[];const used=new Set();let vertices=0;
function slice(geo,height){const pos=geo.attributes.position,idx=geo.index,segments=[];const count=idx?.count||pos.count;
 for(let t=0;t<count;t+=3){const p=[0,1,2].map(j=>{const k=idx?idx.getX(t+j):t+j;return [pos.getX(k),pos.getY(k),pos.getZ(k)];});const cross=[];
 for(let j=0;j<3;j++){const a=p[j],b=p[(j+1)%3];if((a[1]>height)!==(b[1]>height)){const f=(height-a[1])/(b[1]-a[1]);cross.push([a[0]+(b[0]-a[0])*f,a[2]+(b[2]-a[2])*f]);}}
 if(cross.length===2&&Math.hypot(cross[0][0]-cross[1][0],cross[0][1]-cross[1][1])>1e-7)segments.push([...cross[0],...cross[1]]);
 }return segments;}
raw.traverse(o=>{if(!o.isMesh)return;
 let name=o.name||'mesh';let j=1;while(used.has(name))name=`${o.name||'mesh'}_${j++}`;used.add(name);
 const spec=pdf?o.userData.spec:null;
 const override={...spec,...(cfg.objects?.[name]??cfg.objects?.[o.name])};
 if(spec)assert(override.kind===spec.kind && override.levelId===spec.levelId,`PDF classification or level changed for ${name}`);
 if(['window','frame','door-frame','mullion','sash','sill'].includes(override.kind))override.kind='window-frame';
 if(['stair','stairs','slab'].includes(override.kind))override.kind='floor';
 if(['opening','lintel','header'].includes(override.kind))override.kind='wall';
 const source=o.geometry,sourceTriangles=(source.index?.count??source.attributes.position.count)/3;
 const level=levelFor(multi?override.levelId:undefined,name);
 const transform=new THREE.Matrix4().multiplyMatrices(world,o.matrixWorld);
 const colorKey=override.colorKey||'base';
 const explicit=boxNames.has(name);
 const mats=(Array.isArray(o.material)?o.material:[o.material]).map(m=>m?.name||'');
 const labels=[name,override.label,...mats];
 for(let p=o.parent;p&&p!==raw;p=p.parent)labels.push(p.name);
 const structural=labels.some(label=>label && structureHint.test(label));
 const locked=keep.has(name)||override.keepGeometry===true||spec?.keepGeometry===true||structural;
 if(override.kind==='ceiling'&&cfg.omitCeilings===true&&!locked){omittedCeilings.push(name);return;}
 const overThreshold=sourceTriangles>SIMPLIFY_THRESHOLD;
 const eligible=proxyThreshold!==false&&overThreshold&&override.kind==='furniture'&&!locked;
 if(explicit){
  usedProxies.add(name);
  if(!eligible)warnings.push(`Ignored ineligible box proxy: ${name}`);
 }
 let proxy=null,geo;
 if(eligible&&explicit){
  geo=makeFurnitureBox(measureFurnitureBounds(source,transform),transform);
  geo.deleteAttribute('uv');proxy='box';
 }else if(eligible){
  geo=simplifyFurniture(source,transform,name);
  if(geo)proxy='simplified';
  else warnings.push(`Preserved geometry after failed shape check: ${name}`);
 }
 if(!geo){
  geo=source.clone().applyMatrix4(o.matrixWorld).applyMatrix4(world);
  for(const a of Object.keys(geo.attributes))if(!['position','normal'].includes(a))geo.deleteAttribute(a);
  if(!geo.attributes.normal)geo.computeVertexNormals();geo.clearGroups();geo=mergeVertices(geo,1e-6);
 }
 geo.computeBoundingBox();const b=geo.boundingBox,sz=b.getSize(new THREE.Vector3());
 const count=(geo.index?.count??geo.attributes.position.count)/3;
 let kind=override.kind||'furniture';
 // Only reviewed ceiling classifications are omitted; height alone is not enough.
 if(!override.kind){
  if(sz.y<.15&&sz.x*sz.z>8&&b.max.y-level.floorY<.25)kind='floor';
  else if(sz.y>2.7&&b.min.y-level.floorY<.05&&count<300&&mats.some(m=>/墙面/.test(m)))kind='wall';
 }
 assert(count>0 && [...b.min.toArray(),...b.max.toArray()].every(Number.isFinite),`Empty or invalid geometry: ${name}`);
 const classification={sourceTriangles,...locked&&{protectedGeometry:true},...proxy?{proxy}:overThreshold?{highMeshReason:!override.kind?'needs-classification':locked?'keep-geometry':eligible?'preserved-bounds':override.kind==='furniture'?'disabled':'structural'}:{}};
 const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:'#dedbd1',roughness:1}));mesh.name=name;mesh.userData={sourceName:o.name,kind,colorKey,...multi&&{levelId:level.id}};scene.add(mesh);
 objects[name]={kind,colorKey,...override,...multi&&{levelId:level.id}};vertices+=geo.attributes.position.count;
 inventory.push({name,sourceName:o.name,kind,colorKey,min:b.min.toArray(),max:b.max.toArray(),triangles:count,vertices:geo.attributes.position.count,sourceMaterials:mats,sourceId:o.userData?.ID??null,...multi&&{levelId:level.id},...classification});
 if(kind==='wall'||kind==='door'){
  const segments=slice(geo,level.height);
  if(!pdf||segments.length)level.sections.push({name,segments});
 }
});
for(const name of boxNames)assert(usedProxies.has(name),`Unknown boxProxies mesh: ${name}`);
for(const spec of cfg.supplements||[]){
 assert(spec.id&&spec.a&&spec.b&&spec.height>0,'Invalid supplement');
 const name='added-'+spec.id,level=levelFor(spec.levelId,name),baseY=multi?level.floorY+(spec.y??0):(spec.y??spec.floorY??floorY);
 assert(Number.isFinite(baseY)&&!Object.hasOwn(objects,name),`Invalid elevation or duplicate mesh name: ${name}`);
 const [ax,az]=spec.a,[bx,bz]=spec.b,len=Math.hypot(bx-ax,bz-az);assert(len>.15,'Supplement opening too short');
 const geo=new THREE.BoxGeometry(len,spec.height,spec.thickness||.045);geo.rotateY(-Math.atan2(bz-az,bx-ax));geo.translate((ax+bx)/2,baseY+spec.height/2,(az+bz)/2);
 const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:'#dedbd1'}));mesh.name=name;scene.add(mesh);
 objects[name]={kind:spec.kind==='glass'?'glass':'door',colorKey:spec.colorKey||'ochre',added:true,evidence:spec.evidence,assumptions:spec.assumptions,...multi&&{levelId:level.id}};
 inventory.push({name,...objects[name],min:new THREE.Box3().setFromObject(mesh).min.toArray(),max:new THREE.Box3().setFromObject(mesh).max.toArray(),triangles:12});
 if(spec.kind!=='glass')level.sections.push({name,segments:slice(geo,level.height)});
}
for(const f of cfg.fixtures||[]){
 const g=new THREE.Group(),L=f.size[0],W=f.size[1],level=levelFor(f.levelId,f.id);
 const part=(name,geo)=>{const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:'#dedbd1'}));mesh.name='added-'+f.id+'-'+name;g.add(mesh);};
 const box=(x,y,z,dx,dy,dz)=>{const q=new THREE.BoxGeometry(dx,dy,dz);q.translate(x,y,z);return q;};
 if(f.type==='toilet'){part('cistern',box(-L/2+.1,.4,0,.2,.8,W));const q=new THREE.CylinderGeometry(1,1,.28,20);q.scale(L*.40,1,W*.45);q.translate(L*.08,.31,0);part('bowl',q);part('base',box(0,.14,0,L*.55,.28,W*.55));}
 else if(f.type==='vanity'){part('cabinet',box(0,.4,0,L,.8,W));part('top',box(0,.825,0,L+.015,.05,W+.015));const q=new THREE.TorusGeometry(Math.min(L,W)*.32,.018,6,24);q.rotateX(Math.PI/2);q.scale(L/W,1,1);q.translate(0,.855,0);part('basin-rim',q);part('tap',box(0,.96,W*.35,.035,.23,.035));}
 else if(f.type==='shower'){const e=f.evidence;const pipe=e.wall_mount_world;const head=e.head_center_world;const r=e.head_diameter_m;assert(pipe&&head&&r>0,'Shower needs source-derived mount, head and diameter');g.position.set(0,0,0);part('pipe',box(pipe[0],1.3,pipe[1],.025,1.6,.025));part('arm',box((pipe[0]+head[0])/2,2.1,pipe[1],Math.abs(head[0]-pipe[0]),.025,.025));const q=new THREE.CylinderGeometry(r/2,r/2,.025,24);q.translate(head[0],2.08,head[1]);part('spray',q);}
 if(f.type!=='shower'){g.rotation.y=-f.angle;g.position.set(f.center[0],0,f.center[1]);}g.position.y=level.floorY;g.updateMatrixWorld(true);
 for(const c of g.children){const geo=c.geometry.clone().applyMatrix4(c.matrixWorld);const mesh=new THREE.Mesh(geo,c.material);mesh.name=c.name;assert(!Object.hasOwn(objects,mesh.name),`Duplicate mesh name: ${mesh.name}`);scene.add(mesh);objects[mesh.name]={kind:'furniture',colorKey:f.type==='vanity'?'sage':'base',added:true,evidence:f.sourceIds,assumptions:f.assumptions,...multi&&{levelId:level.id}};inventory.push({name:mesh.name,...objects[mesh.name],min:new THREE.Box3().setFromObject(mesh).min.toArray(),max:new THREE.Box3().setFromObject(mesh).max.toArray(),triangles:(geo.index?.count||geo.attributes.position.count)/3});}
}
const additionIds=new Set();
const xyz=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const additions=cfg.additions??[];
assert(Array.isArray(additions),'additions must be an array');
for(const spec of additions){
 assert(spec&&typeof spec.id==='string'&&/^[a-z0-9][a-z0-9_-]*$/i.test(spec.id)&&!additionIds.has(spec.id),'Missing, invalid or duplicate addition ID');
 additionIds.add(spec.id);
 const key=`Addition ${spec.id}`;
 assert(typeof spec.label==='string'&&spec.label.trim(),`${key}: label required`);
 assert(typeof spec.evidence==='string'&&spec.evidence.trim(),`${key}: plan evidence required`);
 assert(xyz(spec.origin)&&Number.isFinite(spec.angle??0),`${key}: invalid world origin or angle`);
 assert(Array.isArray(spec.parts)&&spec.parts.length>0,`${key}: parts required`);
 const angle=-THREE.MathUtils.degToRad(spec.angle??0);
 const plants=new Map();
 function addPart(name,geo,kind,colorKey,levelId,outline){
  geo.computeBoundingBox();
  const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:'#dedbd1',roughness:1}));mesh.name=name;scene.add(mesh);
  objects[name]={kind,colorKey,added:true,additionId:spec.id,label:spec.label,evidence:spec.evidence,assumptions:spec.assumptions,...multi&&{levelId},...(outline===false?{outline:false}:{})};
  inventory.push({name,...objects[name],min:geo.boundingBox.min.toArray(),max:geo.boundingBox.max.toArray(),triangles:geo.index.count/3});
  if(kind==='wall'||kind==='door'){
   const level=levelFor(levelId,name);level.sections.push({name,segments:slice(geo,level.height)});
  }
 }
 for(const [i,part] of spec.parts.entries()){
  const name=`added-${spec.id}-${i+1}`;
  assert(part&&['box','cylinder','crown'].includes(part.shape),`${name}: expected box, cylinder or crown`);
  assert(!Object.hasOwn(objects,name),`${key}: mesh name already exists: ${name}`);
  const kind=part.kind??'furniture',colorKey=part.colorKey??'base',level=levelFor(part.levelId??spec.levelId,name);
  assert(['furniture','door','window-frame','wall','glass','floor','plant'].includes(kind),`${name}: invalid kind`);
  assert(xyz(part.center)&&xyz(part.size)&&part.size.every(n=>n>0),`${name}: invalid center or size`);
  const [w,h,d]=part.size;
  const geo=part.shape==='box'?new THREE.BoxGeometry(w,h,d):part.shape==='crown'
    ?new THREE.IcosahedronGeometry(.5).scale(w,h,d)
    :new THREE.CylinderGeometry(.5,.5,h,kind==='plant'?8:16).scale(w,1,d);
   if(!geo.index)geo.setIndex(Array.from({length:geo.attributes.position.count},(_,i)=>i));
   geo.translate(...part.center).rotateY(angle).translate(...spec.origin);
   if(kind==='plant'){
    geo.deleteAttribute('uv');
    const group=JSON.stringify([colorKey,level.id]);
    if(!plants.has(group))plants.set(group,{name,colorKey,levelId:level.id,geometries:[]});
    plants.get(group).geometries.push(geo);
   }else addPart(name,geo,kind,colorKey,level.id,part.outline);
  }
  for(const {name,colorKey,levelId,geometries} of plants.values()){
   const merged=mergeGeometries(geometries);
   assert(merged,'Cannot merge plant parts: '+spec.id);
   addPart(name,merged,'plant',colorKey,levelId,false);
   for(const geometry of geometries)geometry.dispose();
  }
}
assert(inventory.length,'No mesh geometry found');
const project=pdf?pdfProject(pdf,cfg,objects):null;
if(project)assert(!fs.existsSync(path.join(outDir,'data/project.json')),'Use a new PDF staging directory to preserve reviewed project data');
const triangles=inventory.reduce((sum,m)=>sum+m.triangles,0);
fs.mkdirSync(path.join(outDir,'data'),{recursive:true});fs.mkdirSync(path.join(outDir,'source'),{recursive:true});
const glb=await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:false});fs.writeFileSync(path.join(outDir,'data/model.glb'),Buffer.from(glb));
if(project)fs.writeFileSync(path.join(outDir,'data/project.json'),JSON.stringify(project,null,2));
const report={schema:'model-import/v1',...pdf&&{sourceType:'pdf'},inputFile:path.basename(input),inputSha256:inputHash,scale:unitScale,offset,sourceUnits:raw.userData.unitScaleFactor,vertices,triangles,meshes:inventory,objects,omittedCeilings,boxProxyMinTriangles:proxyThreshold,simplifiedMaxTriangles:MAX_FURNITURE_TRIANGLES,loaderWarnings:[...new Set(warnings)],modelBytes:glb.byteLength,...multi&&{levels}};
const wallSections=multi?{levels:[...byLevel.values()].map(({id,height,sections})=>({id,height,sections}))}:{height:floorY+cutHeight,sections:byLevel.get(undefined).sections};
fs.writeFileSync(path.join(outDir,'source/model-import.json'),JSON.stringify(report,null,2));fs.writeFileSync(path.join(outDir,'source/wall-sections.json'),JSON.stringify(wallSections));
console.log(JSON.stringify({meshes:inventory.length,bodyProxies:inventory.filter(m=>m.proxy).length,highMeshNeedsClassification:inventory.filter(m=>m.highMeshReason==='needs-classification').length,triangles,scale:unitScale,glbBytes:glb.byteLength,kinds:inventory.reduce((a,m)=>(a[m.kind]=(a[m.kind]||0)+1,a),{}),loaderWarnings:report.loaderWarnings.length}));
