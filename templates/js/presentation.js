import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const $ = id => document.getElementById(id);
const MAX_POINTS = 32;
const MAX_CROP_POINTS = 64;
const MAX_NIGHT_LIGHTS = 12;
const floorLights=new Map();
const defaults = { paper:'#F2EFE8', ink:'#343A36', base:'#DAD3C6', wall:'#E7E1D6', floor:'#DAD3C6', ochre:'#A58E6D', blue:'#6A7B87', clay:'#A27866', sage:'#788571' };
const nightPalette={paper:'#272F39',ink:'#929B9E',cut:'#20262D'};
const state = { ready:false, roomId:null, hoverId:null, levelId:null, exploded:false, night:false, view:'overview', colorMode:false, error:null };
let project, renderer, scene, camera, controls, model, capGroup, rooms=[], allBounds, animation=null, raf=0;
const levels=new Map();
const capMaterials=[],interiorCapMaterials=new Map();
const isMulti=()=>levels.size>0;
const activeLevel=()=>levels.get(state.levelId);
const visibleRooms=()=>isMulti()?rooms.filter(r=>r.levelId===state.levelId):rooms;
const shared = {
  uPolygon:{value:Array.from({length:MAX_POINTS},()=>new THREE.Vector2())}, uCount:{value:0},
  uCropPolygon:{value:Array.from({length:MAX_CROP_POINTS},()=>new THREE.Vector2())},uCropCount:{value:0},
  uCrop:{value:0}, uFocus:{value:0}, uFullColor:{value:0}, uCut:{value:1}, uCutY:{value:1.5},
  uRoomCenter:{value:new THREE.Vector2()}, uCameraXZ:{value:new THREE.Vector2()},uWinding:{value:1},
  uViewToWorld:{value:new THREE.Matrix3()}, uInk:{value:new THREE.Color(defaults.ink)}, uNight:{value:0},
};
const meshes=[], edgeLines=[], materialCache=new Map(),wallOverlays=[];
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
const vertex = `
 varying vec3 vWorld; varying vec3 vNormalWorld;
 uniform mat3 uViewToWorld;
 void main(){
   vec4 p=vec4(position,1.0);vec3 n=normal;
   #ifdef USE_INSTANCING
     p=instanceMatrix*p;n=mat3(instanceMatrix)*n;
   #endif
   vec4 w=modelMatrix*p;vWorld=w.xyz;
   vNormalWorld=normalize(uViewToWorld*normalMatrix*n);
   gl_Position=projectionMatrix*viewMatrix*w;
 }`;
const edgeVertex = `
 varying vec3 vWorld;
 void main(){vec4 w=modelMatrix*vec4(position,1.0);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const spatialGLSL = `
 uniform vec2 uPolygon[${MAX_POINTS}],uCropPolygon[${MAX_CROP_POINTS}];uniform int uCount,uCropCount;
 uniform float uUseOuter;
 uniform float uCrop,uFocus,uFullColor,uCut,uCutY,uWall,uGlass,uWinding,uWallPass;
 uniform vec2 uRoomCenter,uCameraXZ;
 varying vec3 vWorld;
 bool inOutline(vec2 p,bool outer){
    int count=outer?uCropCount:uCount;
    bool inside=false;
    for(int i=0;i<${MAX_CROP_POINTS};i++){
      if(i>=count)break;
      int j=i==0?count-1:i-1;
      vec2 a=outer?uCropPolygon[i]:uPolygon[i],b=outer?uCropPolygon[j]:uPolygon[j];
      vec2 e=b-a;float e2=dot(e,e);float t=clamp(dot(p-a,e)/max(e2,.000001),0.,1.);
     if(length(p-(a+t*e))<.006)return true;
     if((a.y>p.y)!=(b.y>p.y)){
       float dy=b.y-a.y;if(abs(dy)<.000001)dy=.000001;
       if(p.x<(b.x-a.x)*(p.y-a.y)/dy+a.x)inside=!inside;
     }
   }
   return inside;
 }
 bool inRoom(vec2 p){return inOutline(p,false);}
 void clipSpatial(){if(uCrop>.5&&!inOutline(vWorld.xz,uUseOuter>.5))discard;if(uCut>.5&&vWorld.y>uCutY)discard;}
 bool nearWall(vec3 surfaceNormal){
   if(uCrop<.5||uWall<.5)return false;
   vec2 d=uCameraXZ-uRoomCenter;d/=max(length(d),.001);
   float nearest=1.e10;vec2 outward=vec2(0.);
   for(int i=0;i<${MAX_POINTS};i++){
     if(i>=uCount)break;int j=i==uCount-1?0:i+1;vec2 a=uPolygon[i],b=uPolygon[j],e=b-a;
     float t=clamp(dot(vWorld.xz-a,e)/max(dot(e,e),.000001),0.,1.);float distance=length(vWorld.xz-(a+t*e));
     if(distance<nearest){nearest=distance;outward=uWinding*vec2(e.y,-e.x)/max(length(e),.001);}
   }
   vec2 n=surfaceNormal.xz/max(length(surfaceNormal.xz),.001);
   return nearest<.60&&dot(outward,d)>.18&&abs(surfaceNormal.y)<.65&&abs(dot(n,outward))>.6;
 }
 void clipWallPass(bool nearSide){
   if(uWallPass>.5){if(uCrop<.5||!nearSide)discard;}
   else if(uWall>.5&&nearSide)discard;
 }
 float wallAlpha(bool nearSide){return nearSide?.20:1.;}`;
const fragment = `${spatialGLSL}
 uniform vec3 uColor,uBase,uInk;uniform float uNight;varying vec3 vNormalWorld;
  #ifdef ROOM_LIGHTS
  uniform vec4 uLampPosition[ROOM_LIGHTS],uLampColor[ROOM_LIGHTS];
  uniform float uLampOffset;
  uniform sampler2D uLampRooms;
  bool insideLampRoom(vec2 p,int lamp){
    float row=(float(lamp)+.5)/float(ROOM_LIGHTS);
    bool inside=false;
    for(int j=0;j<${MAX_POINTS};j++){
      vec4 edge=texture2D(uLampRooms,vec2((float(j)+.5)/float(${MAX_POINTS}),row));
      vec2 a=edge.xy,b=edge.zw,e=b-a;
      if(dot(e,e)<.000001)continue;
      float t=clamp(dot(p-a,e)/dot(e,e),0.,1.);
      if(length(p-a-t*e)<.025)return true;
      if((a.y>p.y)!=(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
    }
    return inside;
  }
  vec3 roomIllumination(vec3 n){
    vec3 incoming=vec3(0.);
    for(int i=0;i<ROOM_LIGHTS;i++){
      vec3 delta=uLampPosition[i].xyz+vec3(0.,uLampOffset,0.)-vWorld;
      float distanceToLamp=length(delta);
      if(distanceToLamp>=uLampPosition[i].w||!insideLampRoom(vWorld.xz,i))continue;
      float falloff=1.-smoothstep(.15,uLampPosition[i].w,distanceToLamp);
      vec3 direction=delta/max(distanceToLamp,.001);
      float surface=max(dot(n,direction),0.);
      float down=mix(1.,.32+.68*max(direction.y,0.),uLampColor[i].w);
      incoming+=uLampColor[i].rgb*falloff*falloff*(.18+.82*surface)*down;
    }
    return incoming;
  }
  #endif
 void main(){
   clipSpatial();vec3 faceNormal=normalize(cross(dFdx(vWorld),dFdy(vWorld)));bool nearSide=nearWall(faceNormal);clipWallPass(nearSide);bool colorOn=uFullColor>.5||(uFocus>.5&&inRoom(vWorld.xz));
   vec3 base=colorOn?uColor:uBase;
   vec3 n=normalize(vNormalWorld);if(!gl_FrontFacing)n=-n;
   float light=dot(n,normalize(vec3(-.55,1.,.35)));
   float tone=light>.52?1.:light>-.12?.90:.80;
   vec3 result=base*tone;
    if(uNight>.5){
      vec3 ambient=base*tone*vec3(.21,.26,.36)+vec3(.025,.034,.058);
      vec3 lamps=vec3(0.);
      #ifdef ROOM_LIGHTS
      lamps=roomIllumination(n);
      #endif
      result=ambient+mix(base,vec3(1.),.25)*lamps;
      
      result=min(result,vec3(.96));
    }
    if(uGlass>.5)result=vec3(.69,.75,.77);
    float alpha=uGlass>.5?.10:wallAlpha(nearSide);
   gl_FragColor=vec4(result,alpha);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }`;
const edgeFragment = `${spatialGLSL}
 uniform vec3 uInk;
 void main(){clipSpatial();float a=uGlass>.5?.35:1.;gl_FragColor=vec4(uInk,a*.65);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }`;

function showStatus(message,type='') { $('status').textContent=message; $('status').className=type; $('status').hidden=!message; }
function fail(error) { state.error=error instanceof Error?error.message:String(error);showStatus('无法载入空间：'+state.error+'。请检查项目数据与模型，并通过本地 HTTP 服务打开。','error'); }
function finite(n){return typeof n==='number'&&Number.isFinite(n);}
function polygonArea(poly){return poly.reduce((sum,p,i)=>{const q=poly[(i+1)%poly.length];return sum+p[0]*q[1]-q[0]*p[1];},0)/2;}
export function pointInPolygon(p,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
function cleanPolygon(poly,label,max=MAX_POINTS){
 if(!Array.isArray(poly))throw new Error(label+' 缺少 polygon');
 const p=poly.map(q=>{if(!Array.isArray(q)||q.length<2||!q.slice(0,2).every(finite))throw new Error(label+' 含无效坐标');return q.slice(0,2);});
 if(p.length>1&&Math.hypot(p[0][0]-p.at(-1)[0],p[0][1]-p.at(-1)[1])<.00001)p.pop();
 if(p.length<3||p.length>max||Math.abs(polygonArea(p))<.001)throw new Error(label+' 需为3—'+max+'点的有效空间轮廓');return p;
}
function roomCenter(poly){const bounds=new THREE.Box2();poly.forEach(p=>bounds.expandByPoint(new THREE.Vector2(...p)));return bounds.getCenter(new THREE.Vector2());}
function validateProject(data){
 if(!data||typeof data!=='object'||!Array.isArray(data.rooms))throw new Error('项目数据缺少 rooms');
 const floorIds=new Set();
 if(data.levels!==undefined){
  if(!Array.isArray(data.levels)||data.levels.length<2)throw new Error('多层项目需至少定义两个楼层');
  for(const floor of data.levels){
   if(!floor||typeof floor.id!=='string'||!floor.id||floorIds.has(floor.id)||!finite(floor.floorY))throw new Error('楼层 ID 重复或标高无效');
   floorIds.add(floor.id);floor.name=String(floor.name||floor.id);
  }
  data.levels.sort((a,b)=>a.floorY-b.floorY);
  if(data.levels.some((floor,i)=>i>0&&floor.floorY<=data.levels[i-1].floorY))throw new Error('各楼层标高必须不同');
 }
 const ids=new Set();data.rooms=data.rooms.map((r,i)=>{
  if(!r||typeof r.id!=='string'||!r.id||ids.has(r.id))throw new Error('房间ID缺失或重复');   ids.add(r.id);if(floorIds.size&&!floorIds.has(r.levelId))throw new Error('房间缺少有效楼层：'+r.id);
  const polygon=cleanPolygon(r.polygon,'房间 '+r.id);
  const cropPolygon=r.cropPolygon?cleanPolygon(r.cropPolygon,'房间外轮廓 '+r.id,MAX_CROP_POINTS):polygon;
  const cropKeep=r.cropKeep??[];
  if(!Array.isArray(cropKeep)||cropKeep.some(n=>typeof n!=='string'||!data.objects?.[n]||(data.levels&&data.objects[n].levelId!==r.levelId)))throw new Error('房间嵌入构件无效：'+r.id);
  return {...r,name:String(r.name||r.id),en:String(r.en||''),polygon,cropPolygon,cropKeep,recess:{value:0},materials:Array.isArray(r.materials)?r.materials:[],images:Array.isArray(r.images)?r.images:[],index:i};
 });
 if(!finite(data.floorY??0)||(data.cutHeight??1.5)!==1.5)throw new Error('楼层标高须有效，单层剖切高度固定为 1.5 m');
 if(typeof data.model!=='string'||!data.model)throw new Error('项目数据缺少模型地址');
 return data;
}
function safeURL(value){if(typeof value!=='string'||!value.trim())throw new Error('资源地址为空');const u=new URL(value,location.href);if(u.protocol==='data:'&&/^data:image\/(?:png|jpeg|webp|avif|gif);base64,/i.test(value)&&$('embedded-project'))return u.href;if(!['http:','https:'].includes(u.protocol))throw new Error('资源地址须为 HTTP(S) 或相对路径');return u.href;}
function safeColor(value,fallback){return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback;}
function installNightLights(){
 for(const room of rooms){
  const specs=room.lights??[];
  if(!Array.isArray(specs))throw new Error('夜景灯位无效：'+room.name);
  if(!specs.length)continue;
  const levelId=isMulti()?room.levelId:undefined;
   const floorY=levels.get(levelId)?.floorY??project.floorY;
   const nextFloor=[...levels.values()].find(l=>l.floorY>floorY)?.floorY??Infinity;
   const list=floorLights.get(levelId)??[];
  for(const light of specs){
   const p=light?.position;
   if(!(Array.isArray(p)&&p.length===3&&p.every(finite)&&pointInPolygon([p[0],p[2]],room.polygon))||!finite(light.range)||light.range<=.15||!finite(light.intensity)||light.intensity<=0||light.intensity>4||!['down','ambient'].includes(light.type??'down'))throw new Error('请核对夜景灯位、范围和亮度：'+room.name);
   if(p[1]<floorY||p[1]>=nextFloor||!['plan','inferred'].includes(light.source)||typeof light.evidence!=='string'||!light.evidence.trim())throw new Error('夜景灯位须位于所属楼层，并注明平面图依据：'+room.name);
    list.push({light,polygon:room.polygon});
  }
  if(list.length>MAX_NIGHT_LIGHTS)throw new Error('每层最多配置 '+MAX_NIGHT_LIGHTS+' 盏夜景灯');
  floorLights.set(levelId,list);
 }
 for(const [id,list] of floorLights){
  const positions=[],colors=[],edges=new Float32Array(list.length*MAX_POINTS*4);
  for(const [i,{light,polygon}] of list.entries()){
   positions.push(new THREE.Vector4(...light.position,light.range));
   const color=new THREE.Color(safeColor(light.color,'#FFD4A0')).multiplyScalar(light.intensity);
   colors.push(new THREE.Vector4(color.r,color.g,color.b,light.type==='ambient'?0:1));
   polygon.forEach((start,j)=>edges.set([...start,...polygon[(j+1)%polygon.length]],(i*MAX_POINTS+j)*4));
  }
  const mask=new THREE.DataTexture(edges,MAX_POINTS,list.length,THREE.RGBAFormat,THREE.FloatType);
  mask.needsUpdate=true;
  floorLights.set(id,{count:list.length,uniforms:{uLampPosition:{value:positions},uLampColor:{value:colors},uLampRooms:{value:mask},uLampOffset:{value:0}}});
 }
}
function makeMaterial(kind,key,edges=false,overlay=false,levelId,recessRoom){
 const id=JSON.stringify([kind,key,edges,overlay,levelId,recessRoom?.id]);if(materialCache.has(id))return materialCache.get(id);
 const wall=['wall','door'].includes(kind),glass=kind==='glass';
 const uniforms={...shared,uUseOuter:recessRoom?.recess??{value:['wall','door','glass','window-frame','floor'].includes(kind)?1:0},uCutY:levels.get(levelId)?.cutY??shared.uCutY,uWallPass:{value:overlay?1:0},uWall:{value:wall?1:0},uGlass:{value:glass?1:0},uColor:{value:new THREE.Color(project.palette[key]||project.palette.base)},uBase:{value:new THREE.Color(kind==='plant'?(project.palette[key]||project.palette.sage):kind==='floor'?project.palette.floor:project.palette.wall)}};
 const lamps=!edges&&!glass&&floorLights.get(levelId);
 if(lamps)Object.assign(uniforms,lamps.uniforms);
 // Give opaque furniture priority where a near wall shares its surface.
 const mat=new THREE.ShaderMaterial({uniforms,defines:lamps?{ROOM_LIGHTS:lamps.count}:{},vertexShader:edges?edgeVertex:vertex,fragmentShader:edges?edgeFragment:fragment,side:THREE.DoubleSide,transparent:glass||edges||overlay,depthWrite:!glass&&!edges&&!overlay,depthTest:true,polygonOffset:!edges,polygonOffsetFactor:1,polygonOffsetUnits:overlay?32:1});
 materialCache.set(id,mat);return mat;
}
function installModel(gltf){
 model=gltf.scene;model.name='project-model';scene.add(model);model.updateMatrixWorld(true);
 const originalMaterials=new Set();let edgeBudget=160000,skipped=0;const overlays=[];
 model.traverse(o=>{
  if(!o.isMesh)return;
  if(o.isSkinnedMesh)throw new Error('检测到骨骼动画网格，请先导出静态设计模型');
  if(!o.geometry?.attributes.position)throw new Error('网格缺少顶点：'+o.name);
  if(!o.geometry.attributes.normal)o.geometry.computeVertexNormals();
  const meta=project.objects?.[o.name]||{};
  const kind=['wall','floor','furniture','glass','door','window-frame','ceiling','plant'].includes(meta.kind)?meta.kind:'furniture';
  if(isMulti()&&!levels.has(meta.levelId))throw new Error('模型构件缺少有效楼层：'+o.name);
  const levelId=isMulti()?meta.levelId:undefined;
   o.userData.presentation={kind,colorKey:meta.colorKey||'base',levelId};
  (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{if(m)originalMaterials.add(m);});
  const recessRoom=rooms.find(r=>r.cropKeep.includes(o.name));
   o.material=makeMaterial(kind,meta.colorKey||'base',false,false,levelId,recessRoom);o.castShadow=false;o.receiveShadow=false;o.visible=true;o.renderOrder=kind==='glass'?6:0;meshes.push(o);
  const triangles=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;
   if(['wall','door'].includes(kind)){
    const material=makeMaterial(kind,meta.colorKey||'base',false,true,levelId);
    const overlay=o.isInstancedMesh?new THREE.InstancedMesh(o.geometry,material,o.count):new THREE.Mesh(o.geometry,material);
    if(o.isInstancedMesh)overlay.instanceMatrix=o.instanceMatrix;
    overlay.name='near-wall:'+o.name;overlay.renderOrder=5;overlay.visible=false;overlays.push([o,overlay]);wallOverlays.push(overlay);
   }
  // shortcut: skip dense fabric/ornamental edges; replace these objects with low-poly proxies if precise silhouettes are needed.
  const limit=['wall','door','floor'].includes(kind)?90000:18000;
  if(kind!=='plant'&&meta.outline!==false&&!o.isInstancedMesh&&triangles<=limit&&edgeBudget>0){
   const edgeGeo=new THREE.EdgesGeometry(o.geometry,38);const count=edgeGeo.attributes.position.count;
   if(count<=edgeBudget&&count>0){const line=new THREE.LineSegments(edgeGeo,makeMaterial(kind,meta.colorKey||'base',true,false,levelId,recessRoom));line.name='outline:'+o.name;line.renderOrder=7;o.add(line);edgeLines.push(line);edgeBudget-=count;}else{edgeGeo.dispose();skipped++;}
  }else skipped++;
 });
 overlays.forEach(([o,overlay])=>o.add(overlay));
 if(isMulti()){
  for(const o of meshes)levels.get(o.userData.presentation.levelId).group.attach(o);
  for(const level of levels.values()){
   level.bounds=new THREE.Box3().setFromObject(level.group);
   if(level.bounds.isEmpty())throw new Error('楼层没有模型构件：'+level.name);
  }
 }
 if(!meshes.length)throw new Error('模型中没有可显示的网格');
 originalMaterials.forEach(m=>m.dispose());
 allBounds=new THREE.Box3().setFromObject(model);if(allBounds.isEmpty())throw new Error('模型范围为空');
 const size=allBounds.getSize(new THREE.Vector3());if(![size.x,size.y,size.z].every(finite)||Math.max(size.x,size.y,size.z)>10000)throw new Error('模型单位或坐标范围异常');
 api.diagnostics={meshCount:meshes.length,outlineCount:edgeLines.length,denseObjectsWithoutEdges:skipped,modelSize:size.toArray(),unclassifiedMeshes:meshes.filter(o=>!project.objects?.[o.name]).map(o=>o.name)};
}
function buildCaps(raw,level){
 const input=Array.isArray(raw)?raw:raw?.loops;if(!Array.isArray(input))throw new Error('截面文件缺少 loops');
 const loops=input.map((p,i)=>{if(!Array.isArray(p)||p.length<3||!p.every(v=>Array.isArray(v)&&v.length>=2&&v.slice(0,2).every(finite)))throw new Error('截面轮廓无效：'+i);return p.map(q=>q.slice(0,2));}).filter(p=>Math.abs(polygonArea(p))>.00001);
 const group=new THREE.Group();group.name=level?'section-caps:'+level.id:'black-section-caps';
 const depths=loops.map((p,i)=>loops.filter((q,j)=>i!==j&&Math.abs(polygonArea(q))>Math.abs(polygonArea(p))&&pointInPolygon(p[0],q)).length);
 const material=new THREE.MeshBasicMaterial({color:project.palette.ink,side:THREE.DoubleSide,depthWrite:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});capMaterials.push(material);
 loops.forEach((p,i)=>{
  if(depths[i]%2)return;
  const shape=new THREE.Shape(p.map(v=>new THREE.Vector2(...v)));
  loops.forEach((q,j)=>{if(depths[j]===depths[i]+1&&pointInPolygon(q[0],p))shape.holes.push(new THREE.Path(q.map(v=>new THREE.Vector2(...v))));});
  const geometry=new THREE.ShapeGeometry(shape);geometry.rotateX(Math.PI/2);geometry.translate(0,(level?.cutY.value??shared.uCutY.value)+.004,0);
  const cap=new THREE.Mesh(geometry,material);cap.renderOrder=8;group.add(cap);
 });
 for(const {outer,holes=[],colorKey='base'} of raw.interiorCaps??[]){
  const shape=new THREE.Shape(outer.map(p=>new THREE.Vector2(...p)));
  for(const hole of holes)shape.holes.push(new THREE.Path(hole.map(p=>new THREE.Vector2(...p))));
  const geometry=new THREE.ShapeGeometry(shape);geometry.rotateX(Math.PI/2);geometry.translate(0,(level?.cutY.value??shared.uCutY.value)+.002,0);
  if(!interiorCapMaterials.has(colorKey)){
   const tint=new THREE.Color(project.palette[colorKey]||project.palette.base).lerp(new THREE.Color(project.palette.paper),.24);
   interiorCapMaterials.set(colorKey,{tint,material:new THREE.MeshBasicMaterial({color:tint,side:THREE.DoubleSide})});
  }
  const cap=new THREE.Mesh(geometry,interiorCapMaterials.get(colorKey).material);cap.name='interior-cut-face';group.add(cap);
 }
 if(level){level.capGroup=group;level.group.add(group);}else{capGroup=group;scene.add(group);}
 api.diagnostics.capCount=(api.diagnostics.capCount??0)+group.children.length;
}
function setLevelVisibility(){
 const floor=activeLevel(),cut=!state.roomId&&(!isMulti()||!!floor);
 const showCeiling=isMulti()&&!floor&&!state.roomId&&!state.exploded&&state.view==='overview';
 for(const o of meshes)if(o.userData.presentation.kind==='ceiling')o.visible=showCeiling;
 for(const level of levels.values()){
  const offset=state.exploded?level.index*project.levelGap:0;
  level.group.position.y=offset;level.group.visible=!floor||floor===level;
  const lamps=floorLights.get(level.id);if(lamps)lamps.uniforms.uLampOffset.value=offset;
  level.cutY.value=level.floorY+project.cutHeight+offset;
  level.capGroup.visible=cut;
 }
 if(capGroup)capGroup.visible=cut;
 shared.uCut.value=cut?1:0;
 model.updateMatrixWorld(true);
}
function setFocus(){
 const room=rooms.find(r=>r.id===(state.roomId||state.hoverId));
 shared.uCount.value=room?room.polygon.length:0;shared.uCrop.value=state.roomId?1:0;shared.uFocus.value=room?1:0;
 shared.uCropCount.value=room?room.cropPolygon.length:0;
  if(room){
   room.polygon.forEach((p,i)=>shared.uPolygon.value[i].set(...p));
   room.cropPolygon.forEach((p,i)=>shared.uCropPolygon.value[i].set(...p));
   shared.uRoomCenter.value.copy(roomCenter(room.polygon));shared.uWinding.value=Math.sign(polygonArea(room.polygon));
  }
  for(const r of rooms)r.recess.value=r.id===state.roomId?1:0;
 shared.uFullColor.value=state.colorMode?1:0;setLevelVisibility();
 wallOverlays.forEach(o=>{o.visible=!!state.roomId;});
 meshes.forEach(o=>{if(['wall','door'].includes(o.userData.presentation.kind))o.renderOrder=0;});
 updateCaption(room);document.querySelectorAll('.room-button').forEach(el=>el.classList.toggle('preview',el.dataset.room===state.hoverId));requestRender();
}
function updateCaption(room){
 const floor=activeLevel(),listed=visibleRooms();
 $('space-name').textContent=room?.name||floor?.name||(isMulti()?(state.exploded?'爆炸分层':'建筑整体'):'整屋');
 $('space-en').textContent=room?.en||(isMulti()&&!floor?'SELECT A LEVEL':state.colorMode?'PALETTE PREVIEW':'HOVER A ROOM TO REVEAL IT');
 $('room-index').textContent=room?String(listed.indexOf(room)+1).padStart(2,'0')+' / '+String(listed.length).padStart(2,'0'):floor?'FLOOR PLAN':'THE WHOLE';
}
function focusBounds(){
 const room=rooms.find(r=>r.id===state.roomId),floor=activeLevel();
 if(!room){
  if(shared.uCut.value){
   const box=(floor?.bounds??allBounds).clone();
   box.max.y=Math.max(box.min.y,Math.min(box.max.y,floor?.cutY.value??shared.uCutY.value));
   return box;
  }
  if(floor)return floor.bounds.clone();
  if(state.exploded){const b=new THREE.Box3();for(const level of levels.values())b.union(level.bounds.clone().translate(new THREE.Vector3(0,level.group.position.y,0)));return b;}
  return allBounds.clone();
 }
 const y=floor?.floorY??project.floorY,top=Math.max(y,Math.min((floor?.bounds??allBounds).max.y,y+3.2));
 const b=new THREE.Box3();room.cropPolygon.forEach(([x,z])=>{b.expandByPoint(new THREE.Vector3(x,y,z));b.expandByPoint(new THREE.Vector3(x,top,z));});return b;
}
function aimCamera(animate=true){
 if(!camera||!allBounds)return;
 const box=focusBounds(),target=box.getCenter(new THREE.Vector3());camera.zoom=1;camera.updateProjectionMatrix();const room=rooms.find(r=>r.id===state.roomId);
 const azimuth=THREE.MathUtils.degToRad(finite(room?.view?.azimuth)?room.view.azimuth:45);
 const elevation=THREE.MathUtils.degToRad(finite(room?.view?.elevation)?THREE.MathUtils.clamp(room.view.elevation,8,85):36);
 const dir=state.view==='top'?new THREE.Vector3(0,1,.0001):new THREE.Vector3(Math.cos(azimuth)*Math.cos(elevation),Math.sin(elevation),Math.sin(azimuth)*Math.cos(elevation));
 const maxSpan=Math.max(box.getSize(new THREE.Vector3()).length(),3);const position=target.clone().addScaledVector(dir,maxSpan*2.8);
 const test=new THREE.OrthographicCamera();test.position.copy(position);test.up.set(0,1,0);test.lookAt(target);test.updateMatrixWorld();
 let xmax=0,ymax=0;for(let i=0;i<8;i++){const p=new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).applyMatrix4(test.matrixWorldInverse);xmax=Math.max(xmax,Math.abs(p.x));ymax=Math.max(ymax,Math.abs(p.y));}
 const aspect=$('viewport').clientWidth/Math.max(1,$('viewport').clientHeight);const half=Math.max(ymax,xmax/aspect,1)*(state.view==='top'?1.40:1.20);
 const destination={position,target,half};if(animate&&!reduceMotion){animation={fromPosition:camera.position.clone(),fromTarget:controls.target.clone(),fromHalf:camera.top,to:destination,start:performance.now()};}else{animation=null;camera.position.copy(position);controls.target.copy(target);setFrustum(half);controls.update();}api.lastFrameBounds={min:box.min.toArray(),max:box.max.toArray()};requestRender();
}
function setFrustum(half){const aspect=$('viewport').clientWidth/Math.max(1,$('viewport').clientHeight);camera.top=half;camera.bottom=-half;camera.left=-half*aspect;camera.right=half*aspect;camera.updateProjectionMatrix();}
function hoverRoom(id=null){if(state.roomId)return;const room=id===null?null:visibleRooms().find(r=>r.id===id);if(id!==null&&!room)throw new Error('未知房间：'+id);if(state.hoverId===id)return;state.hoverId=id;setFocus();}
function selectRoom(id=null){
 if(!state.ready)return false;if(id!==null&&!visibleRooms().some(r=>r.id===id))throw new Error('未知房间：'+id);
 setPhotoMode(false);state.roomId=id;state.hoverId=null;state.view='overview';document.body.dataset.mode=id?'room':'overview';setFocus();renderDetails();syncButtons();aimCamera();return true;
}
function setView(view){if(!['overview','top'].includes(view))throw new Error('未知视角：'+view);state.view=view;setLevelVisibility();syncButtons();aimCamera();}
let returnToExplosion=false;
function selectLevel(id){
 if(!state.ready||!isMulti()||(id!==null&&!levels.has(id)))return false;
 state.levelId=id;state.exploded=id===null&&returnToExplosion;
 buildRoomIndex();return selectRoom(null);
}
function toggleExplosion(){
 if(!isMulti())return;
 returnToExplosion=!state.exploded;selectLevel(null);
}
function goBack(){if(state.roomId)selectRoom(null);else if(state.levelId)selectLevel(null);}
function setColorMode(enabled){state.colorMode=!!enabled;setFocus();syncButtons();}
function setNight(enabled){
 state.night=!!enabled;shared.uNight.value=state.night?1:0;
 const palette=state.night?nightPalette:project.palette;
 document.documentElement.dataset.look=state.night?'night':'day';
 document.documentElement.style.setProperty('--paper',palette.paper);
 document.documentElement.style.setProperty('--ink',palette.ink);
 document.documentElement.style.setProperty('--accent',state.night?'#D1AD78':project.palette.clay);
 scene.background.set(palette.paper);shared.uInk.value.set(palette.ink);
 capMaterials.forEach(m=>m.color.set(state.night?nightPalette.cut:palette.ink));
 for(const {tint,material} of interiorCapMaterials.values())material.color.copy(tint).multiplyScalar(state.night?.31:1);
 syncButtons();requestRender();
}
function syncButtons(){
 $('night-button').setAttribute('aria-pressed',String(state.night));$('night-button').textContent=state.night?'白天':'夜景';
 $('explode-button').hidden=!isMulti();$('explode-button').disabled=!!state.levelId;$('explode-button').setAttribute('aria-pressed',String(state.exploded));$('explode-button').textContent=state.exploded?'合拢楼层':'爆炸分层';
 $('overview-button').classList.toggle('active',state.view==='overview');$('top-button').classList.toggle('active',state.view==='top');$('color-button').setAttribute('aria-pressed',String(state.colorMode));
}
function element(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;}
function buildIndex(){
 $('project-title').textContent=String(project.title||'空间叙事');$('project-subtitle').textContent=String(project.subtitle||'INTERIOR DESIGN · INTERACTIVE PRESENTATION');document.title=String(project.title||'空间叙事')+' · 交互方案';
 for(const level of levels.values()){
  const b=element('button','room-button');b.type='button';b.dataset.level=level.id;
  b.append(element('span','number',String(level.index+1).padStart(2,'0')),element('span','name',level.name),element('span','arrow','↗'));
  b.addEventListener('click',()=>selectLevel(level.id));$('level-list').append(b);
 }
 buildRoomIndex();
}
function buildRoomIndex(){
 $('room-list').replaceChildren();
 for(const room of visibleRooms()){const b=element('button','room-button');b.type='button';b.dataset.room=room.id;b.append(element('span','number',String(room.index+1).padStart(2,'0')));const title=element('span');title.append(element('span','name',room.name),element('span','en',room.en));b.append(title,element('span','arrow','↗'));b.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch')hoverRoom(room.id);});b.addEventListener('pointerleave',()=>hoverRoom(null));b.addEventListener('focus',()=>hoverRoom(room.id));b.addEventListener('blur',()=>hoverRoom(null));b.addEventListener('click',()=>selectRoom(room.id));$('room-list').append(b);}
}
function renderDetails(){
 const room=rooms.find(r=>r.id===state.roomId),floor=activeLevel(),showLevels=isMulti()&&!floor;
 $('level-index').hidden=!showLevels;$('room-index-panel').hidden=!!room||showLevels;
 $('room-detail').hidden=!room;$('return-button').hidden=!room&&!floor;
 $('return-button').textContent=room&&floor?'← 返回'+floor.name:isMulti()?'← 返回楼层目录':'← 返回整屋';
 $('room-index-panel').querySelector('h2').textContent=floor?floor.name+' · 空间目录':'空间目录';
 if(!room){$('sidebar').scrollTop=0;return;}
 $('detail-number').textContent=String(visibleRooms().indexOf(room)+1).padStart(2,'0')+' / '+String(visibleRooms().length).padStart(2,'0');$('detail-name').textContent=room.name;$('detail-en').textContent=room.en;$('detail-description').textContent=room.description||'此空间的设计说明尚未提供。';
 const mats=$('material-list');mats.replaceChildren();if(!room.materials.length)mats.append(element('div','empty-state','尚未提供材料资料。展示配色不代表已确认的实际材料。'));
 for(const m of room.materials){const card=element('div','material-card'),swatch=element('span','swatch');swatch.style.backgroundColor=safeColor(m.color,'#d7d8cb');const text=element('div');text.append(element('p','material-name',String(m.name||'未命名材料')),element('p','material-note',String(m.note||'尚无补充说明')));card.append(swatch,text);mats.append(card);}
 const images=$('image-list');images.replaceChildren();if(!room.images.length)images.append(element('div','empty-state','这个空间还没有关联效果图。可在项目资料中补充后继续汇报。'));
 for(const [i,item] of room.images.entries()){
  const src=typeof item==='string'?item:item?.src;const caption=typeof item==='string'?`${room.name} · 效果图 ${i+1}`:String(item?.caption||item?.name||`${room.name} · 效果图 ${i+1}`);
  try{const url=safeURL(src),b=element('button','image-button'),img=element('img');b.type='button';img.src=url;img.alt=caption;img.loading='lazy';img.addEventListener('error',()=>{img.hidden=true;b.querySelector('span').textContent=caption+' · 图片加载失败';b.disabled=true;});b.append(img,element('span','',caption+' · 放大查看 ↗'));b.addEventListener('click',()=>openImage(url,caption));images.append(b);}catch{images.append(element('div','empty-state','图片地址无效，未加载：'+caption));}
 }
 $('sidebar').scrollTop=0;
}
const plans=new Map();
const inPlan=()=>$('app').dataset.view==='plan';
let planId,planZoom=1;
function syncViewSwitch(){
 $('model-mode').setAttribute('aria-pressed',String(!inPlan()&&$('photo-view').hidden));
 $('plan-mode').setAttribute('aria-pressed',String(inPlan()));
}
function sizePlan(next=planZoom){
 const img=$('plan-image'),stage=$('plan-stage'),ready=inPlan()&&!img.hidden&&img.naturalWidth>0;
 if(ready){
  const x=(stage.scrollLeft+stage.clientWidth/2)/Math.max(img.offsetWidth,stage.clientWidth),y=(stage.scrollTop+stage.clientHeight/2)/Math.max(img.offsetHeight,stage.clientHeight);
  const fit=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight);
  img.style.width=Math.floor(img.naturalWidth*fit*next)+'px';img.style.height=Math.floor(img.naturalHeight*fit*next)+'px';
  if(next!==planZoom){stage.scrollLeft=x*img.offsetWidth-stage.clientWidth/2;stage.scrollTop=y*img.offsetHeight-stage.clientHeight/2;}
 }
 planZoom=next;
 $('plan-zoom-reset').textContent=Math.round(next*100)+'%';
 $('plan-zoom-out').disabled=!ready||next===1;$('plan-zoom-reset').disabled=!ready;$('plan-zoom-in').disabled=!ready||next===4;
}
function showPlan(id){
 const plan=plans.get(id);if(!plan)return;
 planId=id;planZoom=1;
 $('app').dataset.view='plan';$('viewport').hidden=true;$('photo-view').hidden=true;$('sidebar').hidden=true;$('plan-view').hidden=false;
 $('plan-floor').value=id;$('plan-title').textContent=plan.label;
 const img=$('plan-image'),message=$('plan-message');
 img.hidden=true;img.alt=plan.label;message.hidden=false;message.textContent='正在载入平面图…';
 $('plan-stage').scrollTo(0,0);img.src=plan.src;
 if(img.complete&&img.naturalWidth){img.hidden=false;message.hidden=true;}
 sizePlan();syncViewSwitch();
}
function returnToModel(){
 if(inPlan()){
  setPhotoMode(false);
  if(isMulti()&&state.levelId!==planId)selectLevel(planId);
 }else if(!$('photo-view').hidden)closeImage();
}
function connectPlan(){
 for(const id of (isMulti()?levels.keys():['default'])){
  const plan=project.plans?.[id];if(!plan)continue;
  try{plans.set(id,{src:safeURL(plan.src),label:plan.label||((levels.get(id)?.name??'')+'平面图')});}
  catch{console.warn('平面图地址无效：'+id);}
 }
 if(!plans.size)return;
 $('app').classList.add('has-plans');$('view-switch').hidden=false;
 const floor=$('plan-floor');for(const [id,p] of plans){const o=element('option','',levels.get(id)?.name??p.label);o.value=id;floor.append(o);}
 $('plan-floor-picker').hidden=plans.size<2;
 floor.addEventListener('change',()=>showPlan(floor.value));
 $('model-mode').addEventListener('click',returnToModel);
 $('plan-mode').addEventListener('click',()=>showPlan(plans.has(state.levelId)?state.levelId:plans.keys().next().value));
 const img=$('plan-image'),stage=$('plan-stage');
 img.addEventListener('load',()=>{if(inPlan()){img.hidden=false;$('plan-message').hidden=true;sizePlan();}});
 img.addEventListener('error',()=>{if(inPlan()){img.hidden=true;$('plan-message').hidden=false;$('plan-message').textContent='无法读取本层平面图。';sizePlan(1);}});
 $('plan-zoom-in').addEventListener('click',()=>sizePlan(Math.min(4,planZoom*1.5)));
 $('plan-zoom-out').addEventListener('click',()=>sizePlan(Math.max(1,planZoom/1.5)));
 $('plan-zoom-reset').addEventListener('click',()=>sizePlan(1));
 new ResizeObserver(()=>{if(inPlan())sizePlan();}).observe(stage);
}
function setPhotoMode(active){
 $('app').dataset.view=active?'photo':'model';
 $('viewport').hidden=active;
 $('photo-view').hidden=!active;
 $('room-model-mini').hidden=!active;
 $('plan-view').hidden=true;$('sidebar').hidden=false;syncViewSwitch();
}
const photoZoom={scale:1,x:0,y:0};
const MAX_PHOTO_ZOOM=4;
function positionPhoto(){
 const photo=$('room-photo'),stage=photo.parentElement;
 const w=stage.clientWidth,h=stage.clientHeight;
 const fit=Math.min(w/(photo.naturalWidth||w||1),h/(photo.naturalHeight||h||1));
 const dx=Math.max(0,((photo.naturalWidth||w)*fit*photoZoom.scale-w)/2);
 const dy=Math.max(0,((photo.naturalHeight||h)*fit*photoZoom.scale-h)/2);
 photoZoom.x=THREE.MathUtils.clamp(photoZoom.x,-dx,dx);
 photoZoom.y=THREE.MathUtils.clamp(photoZoom.y,-dy,dy);
 photo.style.transform=`translate(${photoZoom.x}px,${photoZoom.y}px) scale(${photoZoom.scale})`;
 stage.classList.toggle('is-zoomed',photoZoom.scale>1);
 $('photo-zoom-reset').textContent=`${Math.round(photoZoom.scale*100)}%`;
 $('photo-zoom-out').disabled=photoZoom.scale===1;
 $('photo-zoom-in').disabled=photoZoom.scale===MAX_PHOTO_ZOOM;
}
function zoomPhoto(value,x=0,y=0){
 const next=THREE.MathUtils.clamp(value,1,MAX_PHOTO_ZOOM),ratio=next/photoZoom.scale;
 photoZoom.x=next===1?0:x+(photoZoom.x-x)*ratio;
 photoZoom.y=next===1?0:y+(photoZoom.y-y)*ratio;
 photoZoom.scale=next;positionPhoto();
}
function connectPhotoZoom(){
 const photo=$('room-photo'),stage=photo.parentElement;
 $('photo-zoom-in').addEventListener('click',()=>zoomPhoto(photoZoom.scale*1.25));
 $('photo-zoom-out').addEventListener('click',()=>zoomPhoto(photoZoom.scale/1.25));
 $('photo-zoom-reset').addEventListener('click',()=>zoomPhoto(1));
 stage.addEventListener('wheel',e=>{
  if(e.ctrlKey||!e.deltaY||e.deltaY>0&&photoZoom.scale===1)return;
  e.preventDefault();
  const box=stage.getBoundingClientRect();
  zoomPhoto(photoZoom.scale*(e.deltaY<0?1.15:1/1.15),e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2);
 },{passive:false});
 let drag;
 stage.addEventListener('pointerdown',e=>{
  if(drag||photoZoom.scale===1||e.button!==0)return;
  drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  stage.setPointerCapture(e.pointerId);stage.classList.add('is-dragging');
 });
 stage.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId||photoZoom.scale===1)return;
  photoZoom.x+=e.clientX-drag.x;photoZoom.y+=e.clientY-drag.y;
  drag.x=e.clientX;drag.y=e.clientY;positionPhoto();
 });
 stage.addEventListener('lostpointercapture',()=>{drag=null;stage.classList.remove('is-dragging');});
 photo.addEventListener('load',positionPhoto);
 new ResizeObserver(()=>{if(stage.clientWidth)positionPhoto();}).observe(stage);
}
function openImage(src,caption){
 if($('photo-view').hidden){
  // Capture the current view before hiding the existing renderer.
  api.settle();
  const canvas=renderer.domElement,thumb=document.createElement('canvas');
  const scale=Math.min(1,600/Math.max(canvas.width,canvas.height));
  thumb.width=Math.max(1,Math.round(canvas.width*scale));thumb.height=Math.max(1,Math.round(canvas.height*scale));
  thumb.getContext('2d').drawImage(canvas,0,0,thumb.width,thumb.height);
  $('mini-model').src=thumb.toDataURL();$('mini-model').alt=$('detail-name').textContent+'的空间模型缩略图';
 }
 $('room-photo').src=src;$('room-photo').alt=caption;$('photo-caption').textContent=caption;
 setPhotoMode(true);zoomPhoto(1);
 if(matchMedia('(max-width:600px)').matches)window.scrollTo(0,0);
 $('sidebar').scrollTop=0;
 $('return-to-model').focus({preventScroll:true});
}
function closeImage(){
 setPhotoMode(false);
 if(matchMedia('(max-width:600px)').matches)window.scrollTo(0,0);
 $('image-list').querySelector('.image-button')?.focus({preventScroll:true});
}
const pointerRaycaster=new THREE.Raycaster();
function pickAtPointer(event){
 if(!camera||!renderer)return null;
 const rect=renderer.domElement.getBoundingClientRect();const ndc=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);pointerRaycaster.setFromCamera(ndc,camera);
 // Raycasting sees uncut geometry; ignore intersections discarded by the same architectural cut as the shaders.
 const hit=pointerRaycaster.intersectObjects(meshes,false).find(h=>{
    const level=levels.get(h.object.userData.presentation.levelId);
  return h.object.visible&&level?.group.visible!==false&&(!shared.uCut.value||h.point.y<=(level?.cutY.value??shared.uCutY.value));
 });
 if(isMulti()&&!activeLevel())return state.exploded?hit?.object.userData.presentation.levelId??null:null;
 const p=hit?.point||pointerRaycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-(activeLevel()?.floorY??project.floorY)),new THREE.Vector3());
 if(!p)return null;
 const matches=visibleRooms().filter(r=>pointInPolygon([p.x,p.z],r.polygon));matches.sort((a,b)=>Math.abs(polygonArea(a.polygon))-Math.abs(polygonArea(b.polygon)));return matches[0]?.id||null;
}
function connectEvents(){
 const canvas=renderer.domElement;let down=null,lastHover=0;
 canvas.addEventListener('pointerdown',e=>{down={x:e.clientX,y:e.clientY,id:e.pointerId,button:e.button};animation=null;});
 canvas.addEventListener('pointermove',e=>{if(state.roomId||e.pointerType==='touch'||e.buttons||performance.now()-lastHover<70)return;lastHover=performance.now();const id=pickAtPointer(e);if(!isMulti()||activeLevel())hoverRoom(id);canvas.style.cursor=id?'pointer':'grab';});
 canvas.addEventListener('pointerup',e=>{if(down&&down.id===e.pointerId&&down.button===0&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<5&&!state.roomId){const id=pickAtPointer(e);if(id){if(isMulti()&&!activeLevel())selectLevel(id);else selectRoom(id);}}down=null;});
 canvas.addEventListener('pointerleave',()=>{down=null;if(!state.roomId)hoverRoom(null);});canvas.addEventListener('pointercancel',()=>{down=null;});
 controls.addEventListener('change',requestRender);
 controls.addEventListener('start',()=>{animation=null;if(!state.roomId)hoverRoom(null);requestRender();});
 $('overview-button').addEventListener('click',()=>setView('overview'));$('top-button').addEventListener('click',()=>setView('top'));$('color-button').addEventListener('click',()=>setColorMode(!state.colorMode));$('return-button').addEventListener('click',goBack);
 $('explode-button').addEventListener('click',toggleExplosion);$('night-button').addEventListener('click',()=>setNight(!state.night));
 connectPhotoZoom();
 $('return-to-model').addEventListener('click',closeImage);
 window.addEventListener('keydown',e=>{if(e.key!=='Escape'||!state.ready)return;if(inPlan()){returnToModel();$('model-mode').focus();}else if(!$('photo-view').hidden)closeImage();else goBack();});
 new ResizeObserver(()=>{const w=$('viewport').clientWidth,h=$('viewport').clientHeight;if(!w||!h)return;renderer.setSize(w,h);if(camera)setFrustum(camera.top||8);requestRender();}).observe($('viewport'));
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();showStatus('图形上下文已中断，请刷新页面重新载入。','error');});
}
function requestRender(){if(!raf&&renderer&&camera&&!state.error)raf=requestAnimationFrame(render);}
function drawFrame(){
 camera.updateMatrixWorld();shared.uViewToWorld.value.setFromMatrix4(camera.matrixWorld);shared.uCameraXZ.value.set(camera.position.x,camera.position.z);$('north-needle').style.transform=`rotate(${THREE.MathUtils.radToDeg(controls.getAzimuthalAngle())}deg)`;renderer.render(scene,camera);api.diagnostics.renderCount=(api.diagnostics.renderCount||0)+1;
}
function render(time){
 raf=0;
 if(animation){const t=Math.min(1,(time-animation.start)/650),k=t*t*(3-2*t);camera.position.lerpVectors(animation.fromPosition,animation.to.position,k);controls.target.lerpVectors(animation.fromTarget,animation.to.target,k);setFrustum(THREE.MathUtils.lerp(animation.fromHalf,animation.to.half,k));if(t===1)animation=null;}
 const moving=controls.update();drawFrame();if(animation||moving)requestRender();
}
const api={ready:false,state,selectRoom,selectLevel,toggleExplosion,hoverRoom,setView,setColorMode,setNight,diagnostics:{},get rooms(){return visibleRooms().map(r=>({id:r.id,name:r.name,polygon:r.polygon}));},settle(){
 if(raf){cancelAnimationFrame(raf);raf=0;}
 if(animation){camera.position.copy(animation.to.position);controls.target.copy(animation.to.target);setFrustum(animation.to.half);animation=null;}
 // Flush damping so automation captures the intended pose rather than an intermediate orbit.
 if(controls){for(let i=0;i<80&&controls.update();i++);if(raf){cancelAnimationFrame(raf);raf=0;}}
 if(renderer)drawFrame();
},get camera(){return camera;},get scene(){return scene;},get renderer(){return renderer;}};
window.__presentation=api;
async function loadJSON(url,label){const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw new Error(label+'加载失败（'+response.status+'）');return response.json();}
async function start(){
 try{
  const embedded=$('embedded-project');
   if(!embedded&&location.protocol==='file:')throw new Error('请打开单文件离线版，或通过本地 HTTP 服务打开本页');
  project=validateProject(embedded?JSON.parse(embedded.textContent):await loadJSON('data/project.json','项目配置'));project.floorY??=0;project.cutHeight??=1.5;
   if(project.levelGap!==undefined&&(!finite(project.levelGap)||project.levelGap<=0))throw new Error('楼层爆炸间距无效');
   project.levelGap??=2.4;
  project.palette=Object.fromEntries(Object.keys(defaults).map(k=>[k,safeColor(project.palette?.[k],defaults[k])]));document.documentElement.style.setProperty('--paper',project.palette.paper);document.documentElement.style.setProperty('--ink',project.palette.ink);document.documentElement.style.setProperty('--accent',project.palette.clay);shared.uInk.value.set(project.palette.ink);shared.uCutY.value=project.floorY+(project.cutHeight??1.5);rooms=project.rooms;
  scene=new THREE.Scene();scene.background=new THREE.Color(project.palette.paper);
   for(const [index,floor] of (project.levels??[]).entries()){
    const group=new THREE.Group();group.name='level:'+floor.id;
    levels.set(floor.id,{...floor,index,group,cutY:{value:floor.floorY+project.cutHeight}});
   }
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.7));renderer.setSize($('viewport').clientWidth,$('viewport').clientHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;renderer.shadowMap.enabled=false;$('viewport').prepend(renderer.domElement);
  camera=new THREE.OrthographicCamera(-10,10,10,-10,.01,2000);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.10;controls.minPolarAngle=.00001;controls.maxPolarAngle=Math.PI/2-.06;controls.minZoom=.3;controls.maxZoom=6;
  buildIndex();showStatus('正在载入设计模型…');const loader=new GLTFLoader();
   const modelData=$('embedded-model')?.textContent;
   const modelBytes=modelData&&(Uint8Array.fromBase64?.(modelData)??Uint8Array.from(atob(modelData),c=>c.charCodeAt(0)));
   const gltf=embedded?await loader.parseAsync(modelBytes.buffer,''):await loader.loadAsync(safeURL(project.model));
    for(const level of levels.values())gltf.scene.add(level.group);
    installNightLights();
    installModel(gltf);
  if(!project.caps)throw new Error('项目缺少 caps，无法生成正确的黑色墙体切口');
   const capData=embedded?JSON.parse($('embedded-caps').textContent):await loadJSON(safeURL(project.caps),'黑色截面数据');
   if(isMulti()){
    for(const level of levels.values()){
     const raw=capData.levels?.find(item=>item.id===level.id);
     if(!raw||!finite(raw.height)||Math.abs(raw.height-level.cutY.value)>.001)throw new Error('楼层截面标高不符：'+level.name);
     buildCaps(raw,level);
    }
   }else{
     if(!finite(capData?.height)||Math.abs(capData.height-shared.uCutY.value)>.001)throw new Error('截面标高不符，请重新生成 1.5 m 截面数据');
     buildCaps(capData);
    }
   connectPlan();connectEvents();setFocus();renderDetails();syncButtons();aimCamera(false);state.ready=true;api.ready=true;showStatus('');
  const params=new URLSearchParams(location.search);if(params.get('explode')==='1'&&isMulti())toggleExplosion();if(params.get('level'))selectLevel(params.get('level'));if(params.get('night')==='1')setNight(true);if(params.get('room'))selectRoom(params.get('room'));if(params.get('view')==='top')setView('top');if(params.get('color')==='1')setColorMode(true);api.settle();
 }catch(error){fail(error);console.error(error);}
}
// Cheap independent checks protect non-convex room selection and its boundary convention.
const lShape=[[0,0],[3,0],[3,1],[1,1],[1,3],[0,3]];
if(!pointInPolygon([.5,2],lShape)||pointInPolygon([2,2],lShape))throw new Error('空间轮廓自检失败');
start();
