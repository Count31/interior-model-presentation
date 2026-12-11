import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../', import.meta.url));
const threeFiles = [
  'LICENSE', 'build/three.module.js', 'build/three.core.js', 'build/three.module.min.js', 'build/three.core.min.js',
  'examples/jsm/controls/OrbitControls.js', 'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/utils/BufferGeometryUtils.js',
];

export function stageViewer(directory) {
  const project = path.resolve(directory);
  const templates = ['index.html', 'css/presentation.css', 'js/presentation.js'];
  const source = [
    ...templates.map(name => [path.join(skill, 'templates', name), name]),
    ...threeFiles.map(name => [path.join(skill, 'node_modules', 'three', name), 'lib/three/' + name]),
  ];
  assert(source.every(([file])=>existsSync(file)), 'Install this skill’s pinned dependencies before staging a viewer.');
  assert(!templates.some(name=>existsSync(path.join(project,name))), 'Use a new viewer directory; existing templates were left untouched.');
  for(const [file,dest] of source){
    const target=path.join(project,dest);
    mkdirSync(path.dirname(target),{recursive:true});
    if(!existsSync(target))copyFileSync(file,target);
  }
  console.log(`Staged shared viewer (${source.length} files): ${project}`);
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  assert(process.argv.length===3,'Usage: node stage_viewer.mjs projectDir');
  stageViewer(process.argv[2]);
}
