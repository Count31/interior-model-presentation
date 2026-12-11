import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync, mkdirSync, copyFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const [directory] = process.argv.slice(2);
assert(directory && process.argv.length===3,'Usage: node stage_white.mjs newProjectDir');
const root = path.resolve(directory);
const template = new URL('../templates/',import.meta.url);
const source = fileURLToPath(template);
const dist = new URL('../../node_modules/three/',import.meta.url);
const sources = readdirSync(source,{recursive:true,withFileTypes:true}).filter(d=>d.isFile())
  .map(d=>path.relative(source,path.join(d.parentPath??d.path,d.name)));
const selected = new Set(['LICENSE','build/three.module.js','build/three.core.js']);
const pending = [];
const imports = /(?:\bfrom\s+|\bimport\s+)["']([^"'\n]+)["']/g;
for(const name of sources.filter(n=>n.endsWith('.js'))){
  const text=readFileSync(path.join(source,name),'utf8');
  for(const [,id] of text.matchAll(imports))if(id.startsWith('three/addons/'))pending.push(id.replace('three/addons/','examples/jsm/'));
}
while(pending.length){
  const name=pending.pop();if(selected.has(name))continue;
  selected.add(name);
  for(const [,id] of readFileSync(new URL(name,dist),'utf8').matchAll(imports))if(id.startsWith('.'))pending.push(path.posix.normalize(path.posix.join(path.posix.dirname(name),id)));
}
assert(sources.every(name=>!existsSync(path.join(root,name))),'Use a new viewer directory; existing templates were left untouched.');
for(const name of sources){
  const dest=path.join(root,name);mkdirSync(path.dirname(dest),{recursive:true});
  if(name==='index.html'){
    const html=readFileSync(path.join(source,name),'utf8');
    const cdn='https://cdn.jsdelivr.net/npm/three@0.172.0/';
    assert(html.includes(cdn));writeFileSync(dest,html.replaceAll(cdn,'./lib/three/'));
  }else copyFileSync(path.join(source,name),dest);
}
for(const name of selected){
  const target=path.join(root,'lib/three',name);mkdirSync(path.dirname(target),{recursive:true});
  copyFileSync(new URL(name,dist),target);
}
copyFileSync(new URL('../LICENSE',import.meta.url),path.join(root,'WHITE-MODEL-LICENSE.txt'));
console.log(`Staged embedded white-model viewer: ${sources.length} template files, ${selected.size} local Three.js files`);
