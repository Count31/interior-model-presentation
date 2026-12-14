import assert from 'node:assert/strict';
import * as THREE from 'three';
import {buildGenericFloor, buildGenericSite} from '../pdf-white/templates/js/w/scene-builder.js';
import {buildComponents} from '../pdf-white/templates/js/w/components.js';
import {planLights, lightRoomContains} from '../pdf-white/templates/js/w/plan-lights.js';

// Only the geometry enters the shared importer. Materials, sections and UI belong to the presentation.
const kinds = {
  slab:'floor', floor:'floor', platform:'floor', step:'floor', 'stair-body':'floor', 'stair-tread':'floor',
  walls:'wall', low:'wall', boundary:'wall', door:'door', frames:'window-frame', sills:'window-frame',
  rail:'window-frame', glass:'glass', roof:'ceiling', furniture:'furniture', cushions:'furniture',
  drape:'furniture', 'drape-sheer':'furniture', terrace:'floor', paving:'floor', lawn:'plant', gravel:'floor',
  water:'floor', 'pool-floor':'floor', 'pool-rim':'floor', planter:'floor', planters:'floor', coping:'floor',
  trees:'plant', moss:'plant', lift:'door', 'lift-panel':'window-frame'
};
const colors = {door:'ochre', wall:'wall', floor:'floor', furniture:'sage', plant:'sage', glass:'blue'};

export function pdfModel(data, cfg) {
  const order = Object.keys(data.floors).sort((a,b)=>data.levels[a].floor-data.levels[b].floor);
  assert(order.length && order.every(id=>/^[\w-]+$/.test(id)), 'Invalid PDF floor IDs');
  const levels = order.map(id=>({id, name:cfg.levels?.find(l=>l.id===id)?.name || id, floorY:data.levels[id].floor}));
  const multi = levels.length>1;
  assert((cfg.scale??1)===1 && (cfg.offset??[0,0,0]).every(n=>n===0), 'PDF geometry already uses world metres');
  if(cfg.levels) assert(multi && cfg.levels.length===levels.length && levels.every(l=>cfg.levels.some(v=>v.id===l.id && v.floorY===l.floorY)), 'PDF elevations differ from presentation');
  if(multi) cfg.levels=levels;
  else {
    assert((cfg.floorY??levels[0].floorY)===levels[0].floorY, 'PDF floorY mismatch');
    cfg.floorY=levels[0].floorY;
  }
  cfg.scale=1;
  const root=new THREE.Group(), floors=Object.create(null), M={};
  for(const [i,id] of order.entries()) {
    const F=data.floors[id];
    assert(F.walls?.length && F.inner?.length && F.slab?.length, `${id}: incomplete reviewed geometry`);
    for(const w of F.windows??[]) assert(Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1])>=.1 && (w.top??Math.min(data.levels[id].ceil-data.levels[id].floor-.35,2.45))>(w.sill??.9)+.09,`${id}: invalid window`);
    const built=buildGenericFloor(data,id,M,{nextFloor:levels[i+1]?.floorY,individualFurniture:true});
    built.group.remove(built.cap,built.sectionCap);
    built.group.add(built.roof);
    floors[id]={...built,M,a:{floor:1}};
  }
  const site=data.site && buildGenericSite(data,M);
  const ground=floors[order.includes('1F')?'1F':order[0]].group;
  if(site) ground.add(site.common,site.veg);
  buildComponents({data,floors,site,siteM:M,scene:ground,order});
  for(const id of order) {
    const group=floors[id].group;
    group.updateMatrixWorld(true);
    const counts=new Map();
    group.traverseVisible(o=>{
      if(!o.isMesh || o.userData.aoProxy || o.name==='leaf-cards')return;
      const kind=kinds[o.name];
      assert(kind,`Unmapped PDF component: ${o.name}`);
      const serial=(counts.get(o.name)??0)+1;
      counts.set(o.name,serial);
      const name=`pdf-${id}-${o.name}-${serial}`;
      const mesh=new THREE.Mesh(o.geometry,o.material);
      mesh.name=name;
      mesh.matrixAutoUpdate=false;
      mesh.matrix.copy(o.matrixWorld);
      mesh.userData.spec={kind,colorKey:colors[kind]??'base',...multi&&{levelId:id},
        ...o.userData.comp && {componentId:o.userData.comp.id}, ...kind!=='furniture'&&{keepGeometry:true}};
      root.add(mesh);
    });
    if(data.floors[id].windows?.length || data.floors[id].glass?.length)assert(counts.has('frames')&&counts.has('glass'),`${id}: missing window geometry`);
    if(data.floors[id].doors?.length)assert(counts.has('door')||counts.has('glass'),`${id}: missing door leaves`);
  }
  return root;
}

export function pdfProject(data,cfg,objects) {
  const multi=!!cfg.levels, rooms=structuredClone(cfg.rooms??[]);
  const plans={};
  for(const [id,floor] of Object.entries(data.floors)) {
    const local=rooms.filter(r=>!multi || r.levelId===id);
    assert(local.length && local.every(r=>r.polygon?.length>=3 && r.cropPolygon?.length>=3),`${id}: supply reviewed rooms with interior polygon and exterior cropPolygon in import.json`);
    const key=multi?id:'default';
    plans[key]=cfg.plans?.[key]??{src:`data/${id}-plan.png`};
    for(const {room,channel, ...lamp} of planLights(floor,data.levels[id],id)) {
      const [x,,z]=lamp.position;
      const matches=local.filter(r=>lightRoomContains(r.polygon,x,z));
      assert(matches.length===1,`${id}: ambiguous room for ${lamp.evidence}`);
      const lights=matches[0].lights??=[];
      if(!lights.some(l=>l.position.every((v,i)=>v===lamp.position[i])))lights.push({...lamp,type:channel==='fill'?'ambient':'down'});
    }
  }
  return {schema:'interior-presentation/v1',title:cfg.title||data.meta.project,subtitle:cfg.subtitle,
    model:'data/model.glb',caps:'data/caps.json',cutHeight:1.5,...multi?{levels:cfg.levels,levelGap:cfg.levelGap}:{floorY:cfg.floorY},
    palette:{paper:'#F2EFE8',ink:'#343A36',base:'#DAD3C6',wall:'#E7E1D6',floor:'#DAD3C6',ochre:'#A58E6D',blue:'#6A7B87',clay:'#A27866',sage:'#788571',...cfg.palette},
    rooms,plans,objects};
}
