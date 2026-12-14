import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {SIMPLIFY_THRESHOLD,MAX_FURNITURE_TRIANGLES,structureHint} from './simplify_furniture.mjs';

// Read-only geometry audit. Only debug/project-validation.json is written.
const finite = Number.isFinite;
const point = p => Array.isArray(p) && p.length === 2 && p.every(finite);
const area = p => p.reduce((s,a,i) => {const b=p[(i+1)%p.length]; return s+a[0]*b[1]-b[0]*a[1];},0)/2;
function distance(p,a,b) {
 const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
 return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}
function inside(p,poly,tol=0) {
 let hit=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++) {
  const a=poly[j],b=poly[i]; if(distance(p,a,b)<=tol)return true;
  if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;
 }
 return hit;
}
function strictInside(p,poly) {
 let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;
}
function selfCross(poly) {
 const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 for(let i=0;i<poly.length;i++)for(let j=i+1;j<poly.length;j++) {
  if(j===i+1 || i===0&&j===poly.length-1)continue;
  const a=poly[i],b=poly[(i+1)%poly.length],c=poly[j],d=poly[(j+1)%poly.length];
  if(cross(a,b,c)*cross(a,b,d)<-1e-14&&cross(c,d,a)*cross(c,d,b)<-1e-14)return true;
 }
 return false;
}
function oddEndpoints(sections) {
 const vertices=new Map(),edges=new Set(),key=p=>p.map(x=>Math.round(x/1e-5)).join(',');
 for(const o of sections)for(const s of o.segments||[]) {
  const a=key(s.slice(0,2)),b=key(s.slice(2)); if(a===b)continue;
  const e=[a,b].sort().join('|');if(edges.has(e))continue;edges.add(e);
  for(const [k,p] of [[a,s.slice(0,2)],[b,s.slice(2)]]){const v=vertices.get(k)||{point:p,degree:0};v.degree++;vertices.set(k,v);}
 }
 return [...vertices.values()].filter(v=>v.degree%2);
}
if(process.argv[2]==='--self-test') {
 assert(selfCross([[0,0],[2,2],[0,2],[2,0]]));assert(!selfCross([[0,0],[2,0],[2,2],[0,2]]));
 assert(inside([1,1],[[0,0],[2,0],[2,2],[0,2]]));assert.equal(oddEndpoints([{segments:[[0,0,1,0],[1,0,1,1]]}]).length,2);
 assert.equal(oddEndpoints([{segments:[[0,0,1,0],[1,0,1,1],[1,1,0,0]]}]).length,0);
 const outer=[[0,0],[4,0],[4,4],[0,4]],hole=[[1,1],[3,1],[3,3],[1,3]];assert.equal(Math.abs(area(outer))-Math.abs(area(hole)),12);
 console.log('validate_project self-checks passed');process.exit(0);
}
const root=path.resolve(process.argv[2]||'');
assert(process.argv[2],'Usage: node scripts/validate_project.mjs projectDir [report.json]');
const findings=[];const add=(severity,code,message,evidence={})=>findings.push({severity,code,message,evidence});
function load(rel,required=false){const f=path.join(root,rel);if(!fs.existsSync(f)){add(required?'error':'warning','missing-file',rel+' is missing');return null;}try{return JSON.parse(fs.readFileSync(f,'utf8'));}catch(e){add('error','invalid-json',rel+': '+e.message);return null;}}
function localFile(rel){if(typeof rel!=='string'||!rel||path.isAbsolute(rel))return null;const p=path.resolve(root,rel);return p.startsWith(root+path.sep)?p:null;}
const project=load('data/project.json',true), imported=load('source/model-import.json'), cfg=load('source/import.json');
const metrics={};
if(project){
 if(project.schema!=='interior-presentation/v1')add('error','schema','Unsupported project schema',{schema:project.schema});
 if(!finite(project.floorY??0)||(project.cutHeight??1.5)!==1.5)add('error','height','Invalid floorY or cutHeight (fixed at 1.5 m)');
 const multi=project.levels!==undefined,levels=new Map(),elevations=new Set();
 if(multi){
  if(!Array.isArray(project.levels)||project.levels.length<2)add('error','level-spec','levels must contain at least two floors');
  for(const l of Array.isArray(project.levels)?project.levels:[]){
   if(!l||typeof l.id!=='string'||!l.id.trim()||typeof l.name!=='string'||!l.name.trim()||!finite(l.floorY)||levels.has(l.id)||elevations.has(l.floorY)){
    add('error','level-spec','Each level needs a unique ID and elevation, and a name',{level:l});continue;
   }
   levels.set(l.id,l);elevations.add(l.floorY);
  }
  for(const [label,config] of [['import config',cfg],['import report',imported]])if(config){
   if(config===cfg && imported?.sourceType==='pdf' && !config.levels)continue;
    if(!Array.isArray(config.levels)||config.levels.length!==levels.size||[...levels.values()].some(l=>!config.levels.some(v=>v?.id===l.id&&v.floorY===l.floorY)))add('error','level-import','Project level elevations differ from '+label);
  }
 }
     const plans=project.plans??{};
  if(imported?.sourceType==='pdf') {
    for(const id of multi?levels.keys():['default'])if(!plans[id])add('error','missing-pdf-plan','Every PDF floor needs its corresponding plan',{id});
    for(const room of Array.isArray(project.rooms)?project.rooms:[])if(!Array.isArray(room.cropPolygon)||room.cropPolygon.length<3||room.cropPolygon.length>64||!room.cropPolygon.every(point))add('error','pdf-room-crop','Check exterior wall and opening crop',{id:room.id});
  }
  if(typeof plans!=='object'||Array.isArray(plans))add('error','plan-spec','plans must map floor IDs (or default for a single floor) to local transparent PNGs');
  else for(const [id,plan] of Object.entries(plans)){
   if(!(multi?levels.has(id):id==='default'))add('error','plan-level','Plan key must match a floor ID or default for a single floor',{id});
   const file=localFile(plan?.src);
   if(!file||!fs.existsSync(file)||path.extname(file).toLowerCase()!=='.png')add('error','plan-file','Plan must refer to a local PNG',{id});
   else {
    const png=fs.readFileSync(file);
    if(!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||png[25]!==6)add('error','plan-alpha','Export the plan as RGBA PNG',{id});
   }
  }
  const rooms=Array.isArray(project.rooms)?project.rooms:[];if(!rooms.length)add('error','rooms','Project needs at least one room');
 const ids=new Set(),lampCounts=new Map();
 for(const r of rooms){
  if(!r.id||ids.has(r.id))add('error','room-id','Missing or duplicate room id',{id:r.id});ids.add(r.id);
  if(multi&&!levels.has(r.levelId))add('error','room-level','Room needs a known levelId',{room:r.id,levelId:r.levelId});
  const p=r.polygon;if(!Array.isArray(p)||p.length<3||!p.every(point)){add('error','room-polygon','Invalid polygon',{room:r.id});continue;}
  if(Math.abs(area(p))<.001||selfCross(p))add('error','room-polygon','Degenerate or self-intersecting polygon',{room:r.id});
  if(p.length>32)add('warning','room-polygon-budget','Room has more than 32 vertices; verify viewer polygon uniform capacity',{room:r.id,vertices:p.length});
  if(r.label&&(!point(r.label)||!inside(r.label,p,.05)))add('warning','room-label','Room label is outside its crop polygon',{room:r.id,label:r.label});
  const levelId=multi?r.levelId:undefined, floorY=multi?levels.get(levelId)?.floorY:(project.floorY??0);
   const nextFloor=Math.min(...[...levels.values()].map(l=>l.floorY).filter(y=>y>floorY));
   const lights=r.lights??[];
   if(!Array.isArray(lights))add('error','room-lights','lights must be an array',{room:r.id});
   else {
    lampCounts.set(levelId,(lampCounts.get(levelId)??0)+lights.length);
    for(const [index,lamp] of lights.entries()){
     const pos=lamp?.position;
     if(!(Array.isArray(pos)&&pos.length===3&&pos.every(finite)&&strictInside([pos[0],pos[2]],p)&&pos[1]>=floorY&&pos[1]<nextFloor)||!finite(lamp.range)||lamp.range<=.15||!finite(lamp.intensity)||lamp.intensity<=0||lamp.intensity>4||!['down','ambient'].includes(lamp.type??'down'))add('error','room-light-position','Lamp needs a valid position in its room and floor, range, intensity and type',{room:r.id,index});
     if(!['plan','inferred'].includes(lamp?.source)||typeof lamp.evidence!=='string'||!lamp.evidence.trim())add('error','room-light-evidence','Lamp must identify its source and cite a specific plan symbol or functional feature',{room:r.id,index});
    }
   }
   for(const im of r.images||[]){const rel=typeof im==='string'?im:im.src||im.url;if(rel&&!/^https?:/.test(rel)&&(!localFile(rel)||!fs.existsSync(localFile(rel))))add('error','room-image','Room image path does not exist',{room:r.id,path:rel});}
 }
 for(const [levelId,count] of lampCounts)if(count>12)add('error','room-lights-budget','Each floor supports at most 12 night lights',{levelId,count});
  metrics.rooms=rooms.length;
 const expectedParts=new Map(),expectedPlants=new Map();
  const additions=cfg?.additions??[];
  if(!Array.isArray(additions))add('error','addition-spec','additions must be an array');
  else for(const spec of additions){
   if(!spec?.id||!Array.isArray(spec.parts)||!spec.parts.length){add('error','addition-spec','Addition needs an ID and parts',{id:spec?.id});continue;}
   for(const [i,part] of spec.parts.entries()){
    const name=`added-${spec.id}-${i+1}`,levelId=part?.levelId??spec.levelId,kind=part?.kind??'furniture';
    if(kind==='plant'){
     const group=JSON.stringify([spec.id,levelId,part.colorKey??'base']);
     if(expectedPlants.has(group))continue;
     expectedPlants.set(group,name);
    }
    expectedParts.set(name,{id:spec.id,kind,levelId});
   }
  }
  const modelFile=localFile(project.model);
 if(!modelFile||!fs.existsSync(modelFile))add('error','model-file','Local model file is missing',{model:project.model});
 else if(path.extname(modelFile).toLowerCase()==='.glb'){
  try{
   const b=fs.readFileSync(modelFile);assert(b.readUInt32LE(0)===0x46546c67&&b.readUInt32LE(4)===2,'Invalid GLB header');assert(b.readUInt32LE(8)===b.length,'GLB byte length mismatch');
   let gltf;for(let off=12;off+8<=b.length;){const n=b.readUInt32LE(off),type=b.readUInt32LE(off+4);assert(off+8+n<=b.length,'Invalid GLB chunk length');if(type===0x4e4f534a)gltf=JSON.parse(b.subarray(off+8,off+8+n).toString());off+=8+n;}
   assert(gltf,'Missing GLB JSON chunk');
   let triangles=0;for(const m of gltf.meshes||[])for(const p of m.primitives||[]){if((p.mode??4)!==4){add('warning','primitive-mode','Non-triangle GLB primitive is not included in triangle count');continue;}triangles+=gltf.accessors[p.indices??p.attributes.POSITION].count/3;}
   metrics.glbTriangles=triangles;metrics.glbMeshes=(gltf.meshes||[]).length;
   const names=(gltf.nodes||[]).filter(n=>n.mesh!==undefined).map(n=>n.name||'');const duplicate=names.filter((n,i)=>names.indexOf(n)!==i);
   if(duplicate.length)add('error','duplicate-object-name','GLB names are not unique',{names:[...new Set(duplicate)]});
   const objects=project.objects||{},missing=names.filter(n=>!objects[n]),stale=Object.keys(objects).filter(n=>!names.includes(n));
   const importedByName=new Map((imported?.meshes??[]).map(mesh=>[mesh.name,mesh]));
    const nodesByName=new Map((gltf.nodes??[]).filter(n=>n.mesh!==undefined).map(n=>[n.name,n]));
    const proxies=(imported?.meshes??[]).filter(mesh=>mesh.proxy==='box'||mesh.proxy==='simplified');
     const simplifiedCount=proxies.filter(mesh=>mesh.proxy==='simplified').length;
     if(simplifiedCount)metrics.simplifiedMeshes=simplifiedCount;
    const unclassifiedHigh=(imported?.meshes??[]).filter(mesh=>mesh.highMeshReason==='needs-classification').map(mesh=>mesh.name);
    if(proxies.length>simplifiedCount)metrics.boxProxies=proxies.length-simplifiedCount;
    if(unclassifiedHigh.length)add('error','high-mesh-classification','Classify dense source meshes before approving the web export',{names:unclassifiedHigh});
              for(const mesh of imported?.meshes??[]){
      const spec=objects[mesh.name];
      const protectedPart=mesh.protectedGeometry || mesh.kind!=='furniture' || spec?.keepGeometry || spec?.kind!=='furniture' ||
        [mesh.name,mesh.sourceName,...mesh.sourceMaterials??[]].some(s=>s && structureHint.test(s));
      if(mesh.proxy && (protectedPart || !(mesh.sourceTriangles>SIMPLIFY_THRESHOLD)))add('error','unsafe-proxy','Only reviewed non-structural objects above 1500 triangles may be reduced',{name:mesh.name});
      if(!protectedPart && !(mesh.sourceTriangles<=SIMPLIFY_THRESHOLD))continue;
      const node=nodesByName.get(mesh.name);
      const parts=gltf.meshes?.[node?.mesh]?.primitives??[];
      const actual=parts.reduce((n,p)=>n+gltf.accessors[p.indices??p.attributes.POSITION].count/3,0);
      if(!node || !actual || actual!==(mesh.sourceTriangles??mesh.triangles) || mesh.kind!==spec?.kind)
        add('error','preserved-component','Missing, reduced or reclassified protected geometry',{name:mesh.name,actual});
     }
     for(const mesh of proxies){
     const primitives=gltf.meshes?.[nodesByName.get(mesh.name)?.mesh]?.primitives??[];
     const faces=primitives.reduce((sum,p)=>sum+((p.mode??4)===4?(gltf.accessors[p.indices??p.attributes.POSITION]?.count??NaN)/3:NaN),0);
     if(mesh.proxy==='box'&&(faces!==12||mesh.triangles!==12))add('error','box-proxy-geometry','Web box proxy must export exactly 12 triangles',{name:mesh.name,faces});
      if(mesh.proxy==='simplified'){
       const compact=primitives.every(p=>gltf.accessors[p.attributes.POSITION]?.count<=(gltf.accessors[p.indices]?.count??0));
       if(!(faces>=1&&faces<=MAX_FURNITURE_TRIANGLES&&faces===mesh.triangles&&compact))add('error','simplified-geometry','Simplified furniture must contain 1–100 triangles with compact vertex data',{name:mesh.name,faces});
      }
    }
   for(const [name,part] of expectedParts){
    const mesh=importedByName.get(name);
    if(!names.includes(name)||!mesh?.added||mesh.additionId!==part.id)add('error','addition-missing','Configured part missing from GLB or import report',{name,id:part.id});
    if(objects[name]?.kind!==part.kind)add('error','addition-classification','Added part missing expected viewer classification',{name,kind:part.kind});
     if(multi&&objects[name]?.levelId!==part.levelId)add('error','addition-level','Added part has wrong level',{name,expected:part.levelId});
   }
   if(missing.length)add('error','classification-coverage','GLB objects missing explicit classification',{names:missing});
   if(multi)for(const name of names){
     const levelId=objects[name]?.levelId;
     if(!levels.has(levelId))add('error','mesh-level','Mesh needs a known levelId',{name,levelId});
     else if(imported&&importedByName.get(name)?.levelId!==levelId)add('error','mesh-import-level','Mesh level differs from import report',{name,levelId});
    }
    if(stale.length)add('warning','stale-classification','Project classifications have no matching GLB node',{names:stale});
   const ceilings=names.filter(name=>objects[name]?.kind==='ceiling'||cfg?.objects?.[name]?.kind==='ceiling');
    if((cfg?.omitCeilings===true||project.omitCeilings===true)&&ceilings.length)add('error','ceiling-exported','This project requires ceiling meshes to be omitted',{names:ceilings});
    for(const [name,v] of Object.entries(objects)){if(!['wall','door','glass','floor','furniture','hidden','ceiling','window-frame','plant'].includes(v.kind))add('error','classification-kind','Unknown object kind',{name,kind:v.kind});if(v.colorKey&&!project.palette?.[v.colorKey])add('error','palette-key','Unknown palette key',{name,colorKey:v.colorKey});}
   if(imported&&triangles!==imported.triangles)add('error','triangle-report','Import triangle total does not match delivered GLB',{reported:imported.triangles,actual:triangles,inventorySum:imported.meshes?.reduce((a,m)=>a+(m.triangles||0),0)});
  }catch(e){add('error','model-glb',e.message);}
 }
 if(imported){
  if(!finite(imported.scale)||imported.scale<=0)add('error','model-scale','Invalid import scale');
  if(finite(imported.sourceUnits)&&Math.abs(imported.scale-imported.sourceUnits*.01)>1e-9)add('warning','unit-override','Explicit import scale differs from FBX centimetre metadata; record an independent dimensional reference',{scale:imported.scale,metadataMetersPerUnit:imported.sourceUnits*.01});
  if(cfg&&Math.abs(cfg.scale-imported.scale)>1e-9)add('error','stale-import-config','Saved import config differs from actual model import',{config:cfg.scale,actual:imported.scale});
  const floor=project.floorY??0,added=imported.meshes.filter(m=>m.added);metrics.addedMeshes=added.length;
  for(const m of added){
   if(!m.min?.every(finite)||!m.max?.every(finite)){add('error','supplement-bounds','Invalid bounds',{name:m.name});continue;}
   const levelFloor=multi?levels.get(m.levelId)?.floorY:floor;
    if(m.min[1]<levelFloor-.025)add('error','supplement-floor','Supplement extends below configured floor',{name:m.name,minY:m.min[1],floorY:levelFloor});
   const corners=[[m.min[0],m.min[2]],[m.max[0],m.min[2]],[m.max[0],m.max[2]],[m.min[0],m.max[2]]];
   if(corners.some(p=>!rooms.some(r=>(!multi||r.levelId===m.levelId)&&Array.isArray(r.polygon)&&r.polygon.every(point)&&inside(p,r.polygon,.025))))add('warning','supplement-outside','Supplement AABB is not fully within room crop union (+25mm tolerance)',{name:m.name,min:m.min,max:m.max});
  }
  for(const s of cfg?.supplements||[]){
    if(!point(s.a)||!point(s.b)||!finite(s.height)||s.height<=0)add('error','supplement-spec','Invalid supplement spec',{id:s.id});
    if(!s.evidence)add('warning','supplement-evidence','Supplement lacks source evidence',{id:s.id});
    const m=added.find(m=>m.name==='added-'+s.id);
    if(!m){add('error','supplement-missing','Configured supplement not exported',{id:s.id});continue;}
    if(multi&&(!levels.has(s.levelId)||m.levelId!==s.levelId))add('error','supplement-level','Supplement has wrong or missing level',{id:s.id});
    const expected=multi?levels.get(s.levelId)?.floorY+(s.y??0):(s.y??s.floorY??floor);
    if(!finite(expected)||Math.abs(m.min?.[1]-expected)>.025)add('error','supplement-elevation','Exported door bottom differs from configured floor',{id:s.id,bottom:m.min?.[1],expected});
   }
  for(const f of cfg?.fixtures||[]){if(!['toilet','vanity','shower'].includes(f.type))add('error','fixture-type','Unsupported fixture type is silently dropped by importer',{id:f.id,type:f.type});if(!point(f.center)||!point(f.size)||f.size.some(v=>v<=0))add('error','fixture-spec','Invalid fixture footprint',{id:f.id});if(f.type==='shower'){const a=f.evidence?.wall_mount_world,b=f.evidence?.head_center_world;if(point(a)&&point(b)&&Math.abs(a[1]-b[1])>.001)add('error','shower-arm-axis','Current importer builds arm only along X; source requires Z span',{id:f.id,a,b});}}
 }
 const capPath=localFile(project.caps),caps=capPath&&fs.existsSync(capPath)?JSON.parse(fs.readFileSync(capPath,'utf8')):null;
 if(!caps)add('error','cap-file','Missing cap data');
 else{
  const sections=load('source/wall-sections.json',multi);
  function indexLevels(data,code){
   const entries=new Map();
   if(!Array.isArray(data.levels)){add('error',code,'Missing per-level data');return entries;}
   for(const entry of data.levels){
    if(!levels.has(entry?.id)||entries.has(entry.id)){add('error',code,'Unknown or duplicate level',{levelId:entry?.id});continue;}
    entries.set(entry.id,entry);
   }
   return entries;
  }
  function checkCut(cap,section,l){
   const expected=l.floorY+(project.cutHeight??1.5),levelId=l.id;
   if(!finite(cap.height)||Math.abs(cap.height-expected)>.001)add('error','cap-height','Section sample height differs from world cut plane',{levelId,sampleY:cap.height,worldCutY:expected});
   const loops=Array.isArray(cap.loops)?cap.loops:[];if(!loops.length)add('error','cap-loops','No cap loops',{levelId});
   const good=loops.filter((p,i)=>{if(!Array.isArray(p)||p.length<3||!p.every(point)||Math.abs(area(p))<1e-5||selfCross(p)){add('error','cap-loop','Invalid or self-intersecting cap contour',{levelId,index:i});return false;}return true;});
   const nesting=good.map((p,i)=>good.filter((q,j)=>i!==j&&Math.abs(area(q))>Math.abs(area(p))&&strictInside(p[0],q)).length);
   const parityArea=good.reduce((s,p,i)=>s+(nesting[i]%2?-1:1)*Math.abs(area(p)),0);
   if(finite(cap.area)&&Math.abs(cap.area-parityArea)>1e-5)add('warning','cap-area','Reported polygonized cap area differs from viewer even/odd filled area',{levelId,reported:cap.area,viewerParity:parityArea});
   if(section){
    if(!finite(section.height)||Math.abs(section.height-expected)>.001)add('error','section-height','Wall intersections sampled at wrong world elevation',{levelId,sampleY:section.height,worldCutY:expected});
    const rows=Array.isArray(section.sections)?section.sections:[];
    if(!Array.isArray(section.sections))add('error','section-spec','Missing wall sections array',{levelId});
    const valid=rows.filter(s=>{
     if(!s||!Array.isArray(s.segments)||!s.segments.every(p=>Array.isArray(p)&&p.length===4&&p.every(finite))){add('error','section-spec','Invalid wall section segments',{levelId,name:s?.name});return false;}
     if(multi&&project.objects?.[s.name]?.levelId!==levelId)add('error','section-mesh-level','Section mesh has a different or unknown level',{levelId,name:s.name});
     return true;
    });
    const odd=oddEndpoints(valid);if(odd.length)add('error','cap-open-sections','Wall intersection graph has odd-degree/open endpoints; some walls may remain uncapped',{levelId,count:odd.length,sample:odd.slice(0,12)});
    const empty=valid.filter(s=>!s.segments.length).map(s=>s.name);if(empty.length)add('warning','section-empty','Classified section objects have no intersections at cut plane',{levelId,names:empty});
   }
   return {loops:loops.length,holes:nesting.filter(n=>n%2).length,parityArea,reportedArea:cap.area};
  }
  if(multi){
   const capLevels=indexLevels(caps,'cap-level'),sectionLevels=sections&&indexLevels(sections,'section-level');
   metrics.caps={levels:[...levels.values()].flatMap(l=>{
    const cap=capLevels.get(l.id),section=sectionLevels?.get(l.id);
    if(!cap){add('error','cap-level','Missing floor cap',{levelId:l.id});return [];}
    if(sections&&!section)add('error','section-level','Missing floor wall sections',{levelId:l.id});
    return [{id:l.id,...checkCut(cap,section,l)}];
   })};
  }else metrics.caps=checkCut(caps,sections,{floorY:project.floorY??0});
 }
 const alignmentFile=path.join(root,'source/plan-model-alignment.json');if(fs.existsSync(alignmentFile)){
  const a=JSON.parse(fs.readFileSync(alignmentFile,'utf8'));const keys=['pdf_x_bounds','pdf_y_bounds','scale_x','scale_z','world_bounds'];
  if(keys.every(k=>a[k]!==undefined)){
   const map=([x,z])=>[(x-a.pdf_x_bounds[0])*a.scale_x+a.world_bounds[0][0],(z-a.pdf_y_bounds[0])*a.scale_z+a.world_bounds[0][1]];
   const checks=(a.cross_checks||[]).map(c=>({...c,computed:map(c.pdf),deltaM:Math.hypot(...map(c.pdf).map((v,i)=>v-c.world[i]))}));metrics.alignment={checks};
   for(const c of checks)if(c.deltaM>.002)add('error','alignment-formula','Stored world coordinate differs from source transform',{name:c.name,deltaM:c.deltaM});
   const anisotropy=Math.abs(a.scale_x-a.scale_z)/Math.max(Math.abs(a.scale_x),Math.abs(a.scale_z));if(anisotropy>.01)add('warning','alignment-anisotropy','Plan mapping distorts X and Z scales by more than 1%',{anisotropy});
  }else add('warning','alignment-schema','Alignment data lacks machine-readable transform');
 }else add('warning','alignment-missing','No source/model mapping found for independent overlay validation');
}
const report={schema:'project-validation/v1',projectDir:root,errors:findings.filter(f=>f.severity==='error').length,warnings:findings.filter(f=>f.severity==='warning').length,metrics,findings,limits:['Room-bound check uses exported mesh AABBs and union of crop polygons, not triangle-level clash testing.','Cap open-end check uses unique raw segment endpoints at 0.01mm precision; un-noded crossings can require separate topology review.','This audit does not replace image review, model/plan visual alignment, or browser interaction checks.']};
const output=process.argv[3]?path.resolve(process.argv[3]):path.join(root,'debug/project-validation.json');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({report:output,errors:report.errors,warnings:report.warnings,metrics}));process.exitCode=report.errors?1:0;
