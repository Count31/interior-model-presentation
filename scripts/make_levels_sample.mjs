import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {stageViewer} from './stage_viewer.mjs';

const [directory, python] = process.argv.slice(2);
assert(directory && python, 'Usage: node make_levels_sample.mjs empty-output-dir python');
const root = path.resolve(directory);
assert(!fs.existsSync(root) || fs.readdirSync(root).length === 0, 'Use an empty output directory');
const write=(name,value)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value,null,2));};


const levels=[{id:'one',name:'一层',floorY:0},{id:'two',name:'二层',floorY:3.3}];
const rooms=[],objects={};let vertex=1,obj='';
function box(level,name,kind,[x,y,z],[w,h,d],colorKey='base'){
 const id=level.id+'-'+name;objects[id]={kind,colorKey,levelId:level.id};
 obj+='o '+id+'\n';
 for(const a of [-1,1])for(const b of [-1,1])for(const c of [-1,1])obj+=`v ${x+a*w/2} ${y+b*h/2} ${z+c*d/2}\n`;
 for(const face of [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]])obj+='f '+face.map(i=>vertex+i).join(' ')+'\n';
 vertex+=8;
}
for(const [i,l] of levels.entries()){
 const y=l.floorY,c=i?'blue':'sage';
 box(l,'slab','floor',[0,y-.12,0],[6,.24,4.6]);
 box(l,'back','wall',[0,y+1.5,-2.2],[6,3,.18]);
 box(l,'left','wall',[-2.9,y+1.5,0],[.18,3,4]);
 box(l,'front','wall',[0,y+1.5,2.2],[6,3,.18]);
 box(l,'right','wall',[2.9,y+1.5,0],[.18,3,4]);
 box(l,'ceiling','ceiling',[0,y+3.12,0],[6,.24,4.6]);
 box(l,'table','furniture',[.4,y+.42,-.45],[1.6,.84,.9],c);
 box(l,'bench','furniture',[-1.45,y+.42,.65],[1.55,.84,.7],'ochre');
 box(l,'cabinet','furniture',[-1.85,y+1.35,-1.25],[.85,2.7,.55],c);
 rooms.push({id:l.id+'-room',levelId:l.id,name:i?'阅览室':'展厅',en:i?'READING ROOM':'GALLERY',polygon:[[-3,-2.3],[3,-2.3],[3,2.3],[-3,2.3]],lights:[{position:[.8,y+2.35,.2],range:4.7,intensity:1.55,source:'plan',evidence:'合成验收平面 · '+l.id+' · 灯位 L01',color:i?'#FFDAA5':'#FFC997'}]});
}
write('source/demo.obj',obj);
write('source/import.json',{scale:1,levels,cutHeight:1.5,objects});
const script=name=>fileURLToPath(new URL(name,import.meta.url));
execFileSync(process.execPath,[script('import_model.mjs'),path.join(root,'source/demo.obj'),root,path.join(root,'source/import.json')],{stdio:'inherit'});
execFileSync(python,[script('build_caps.py'),root],{stdio:'inherit'});
const imported=JSON.parse(fs.readFileSync(path.join(root,'source/model-import.json')));
assert.deepEqual(imported.omittedCeilings,[]);
assert.equal(Object.values(imported.objects).filter(o=>o.kind==='ceiling').length,levels.length);
write('data/project.json',{schema:'interior-presentation/v1',title:'双层展厅 · 交互样例',subtitle:'建筑整体 / 分层轴测 / 空间',model:'data/model.glb',caps:'data/caps.json',levels,rooms,objects:imported.objects,palette:{paper:'#F2EFE8',ink:'#343A36',base:'#DAD3C6',wall:'#E7E1D6',floor:'#DAD3C6',sage:'#788571',blue:'#6A7B87',ochre:'#A58E6D',clay:'#A27866'}});
stageViewer(root);
execFileSync(process.execPath,[script('validate_project.mjs'),root],{stdio:'inherit'});
console.log('Two-floor synthetic sample ready:',root);
