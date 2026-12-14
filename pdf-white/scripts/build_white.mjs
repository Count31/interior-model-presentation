import assert from 'node:assert/strict';
import {existsSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {makeGrid} from './grid.mjs';
import {furniturePieces, classify, toTuples} from './furn.mjs';
import {planLights} from '../templates/js/w/plan-lights.js';

const [file, project] = process.argv.slice(2);
assert(file && project && process.argv.length===4,'Usage: node build_white.mjs reviewed-white-plan.json newProjectDir');
const read = f => JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const config = read(file);
assert(['flat','duplex','villa'].includes(config.typology),'Specify the confirmed building typology');
assert(config.floors?.length,'At least one reviewed floor is required');
assert(config.typology!=='flat'||config.floors.length===1,'Use duplex or villa for more than one floor');
const payload = {meta:{project:String(config.title||'室内空间汇报'),typology:config.typology},levels:{},floors:{},labels:[]};
if(config.site)payload.site=config.site;
for(const f of config.floors){
  const {id,origin,scale,level,layers,reviewed={}}=f;
  assert(/^[A-Za-z0-9_-]+$/.test(id)&&!Object.hasOwn(payload.floors,id),'Invalid or duplicate floor ID');
  assert(Array.isArray(origin)&&origin.length===2&&origin.every(Number.isFinite)&&Number.isFinite(scale)&&scale>0,`${id}: supply measured PDF origin and metres per point`);
  assert([level?.floor,level?.slab0,level?.ceil].every(Number.isFinite)&&level.slab0<=level.floor&&level.floor<level.ceil,`${id}: invalid elevation table`);
  const vectors=read(path.resolve(path.dirname(file),f.vectors));
  assert(vectors.layers&&Object.keys(vectors.layers).some(n=>n!=='_default'&&Object.values(vectors.layers[n]).some(x=>x.length)),`${id}: usable named vector layers required`);
  const pt=([x,z])=>[(x-origin[0])*scale,(z-origin[1])*scale];
  const seg=s=>[...pt(s.slice(0,2)),...pt(s.slice(2))];
  function pick(kind){
    const names=layers?.[kind]??[];
    assert(Array.isArray(names),`${id}: ${kind} expects exact layer names`);
    return names.map(n=>{assert(n!=='_default'&&Object.hasOwn(vectors.layers,n),`${id}: missing named layer ${n}`);return vectors.layers[n];});
  }
  const walls=pick('walls'), wallSegs=walls.flatMap(l=>l.s.map(seg));
  const windows=pick('windows').flatMap(l=>l.s.map(seg));
  const boundary=pick('boundary').flatMap(l=>l.s.map(seg));
  const solids=walls.flatMap(l=>l.f.map(p=>p.map(pt)));
  const all=[...wallSegs,...windows,...boundary,...solids.flatMap(p=>p.map((a,i)=>[...a,...p[(i+1)%p.length]]))];
  assert(walls.length&&all.length,`${id}: map verified wall layers before generation`);
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
  for(const [x,z,X,Z] of all){x0=Math.min(x0,x,X);z0=Math.min(z0,z,Z);x1=Math.max(x1,x,X);z1=Math.max(z1,z,Z);}
  assert([x0,z0,x1,z1].every(Number.isFinite)&&(x1-x0+2)*(z1-z0+2)/.0025<=4e6,`${id}: crop to one plan and verify the scale`);
  const g=makeGrid(x0-1,z0-1,x1+1,z1+1);
  let wall=g.extractWalls(wallSegs,null,{closeR:2,minCells:5}).mask;
  for(const polygon of solids)wall=g.OR(wall,g.fillLoops([polygon]));
  const glazing=g.extractGlass(windows,{closeR:1,minCells:4,minLen:.3});
  if(layers?.doors?.length && pick('doors').some(l=>l.s.length||l.f.length) && !reviewed.doors?.length && !reviewed.doorReview)
    throw Error(`${id}: mapped door symbols require reviewed.doors or a documented doorReview`);
  if(windows.length && !reviewed.windows?.length && !(reviewed.glass??glazing.glass).length && !reviewed.windowReview)
    throw Error(`${id}: window layer produced no windows. Review windows/glass or document windowReview`);
  const barrier=g.OR(wall,g.raster([...windows,...boundary,...(reviewed.openings??[])]));
  const slab=g.inv(g.floodExterior(g.close(barrier,2)));
  // Reviewed extents take precedence over the padded raster estimate at the jambs.
  const glass=reviewed.glass??glazing.glass.filter(([x,z,X,Z])=>!(reviewed.windows??[]).some(({a,b})=>
    Math.min(Math.hypot(x-a[0],z-a[1],X-b[0],Z-b[1]),Math.hypot(x-b[0],z-b[1],X-a[0],Z-a[1]))<.15));
  if(reviewed.windows?.length || reviewed.glass!==undefined){
    const cuts=[...glass.map(([x,z,X,Z])=>({a:[x,z],b:[X,Z],t:.2})),...reviewed.windows??[]];
    for(const {a,b,t=.2} of cuts){
      const dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);
      assert(len>=.1 && t>0,`${id}: invalid window span or depth`);
      const edge=([x,z],k)=>[x-k*dz*t/(2*len),z+k*dx*t/(2*len)];
      wall=g.ANDNOT(wall,g.fillLoops([[edge(a,-1),edge(b,-1),edge(b,1),edge(a,1)]]));
    }
  }else wall=g.ANDNOT(wall,g.dilate(glazing.glassM,1));
  if(reviewed.openingCuts?.length)wall=g.ANDNOT(wall,g.rectMask(reviewed.openingCuts));
  const inner=g.ANDNOT(slab,wall);
  const innerLoops=g.contours(inner,{minArea:.15});
  assert(innerLoops.length,`${id}: no enclosed interior; review walls, window layer and closure across door openings`);
  const floor={slab:g.contours(slab,{minArea:.3}),inner:innerLoops,walls:g.contours(wall,{minArea:.015}),glass};
  // Upstream OBB candidates still need a category check before delivery.
  const groups=Object.fromEntries(['furn','hiCab','loCab','fixt'].map(k=>[k,pick(k).flatMap(l=>l.s.map(seg))]));
  floor.furniture=reviewed.furniture??toTuples(classify(furniturePieces(groups),id));
  for(const key of ['low','platforms','windows','glass','glassPartitions','doors','headers','curtains','stairs','rail','roof','lights'])if(reviewed[key]!==undefined)floor[key]=reviewed[key];
  planLights(floor,level,id);
   payload.floors[id]=floor;payload.levels[id]=level;
  for(const label of reviewed.labels??[])payload.labels.push({...label,f:id});
  console.log(`${id}: ${floor.walls.length} wall contours, ${floor.inner.length} interior contours, ${floor.furniture.length} furniture candidates`);
}
const target=path.resolve(project,'data/white.json');
assert(!existsSync(target),'Existing white.json left untouched; build in a review directory first.');
mkdirSync(path.dirname(target),{recursive:true});
writeFileSync(target,JSON.stringify(payload,null,2)+'\n');
console.log(`Intermediate geometry only: ${target}. Validate and overlay, then run scripts/import_model.mjs on this file and finish the presentation.`);
