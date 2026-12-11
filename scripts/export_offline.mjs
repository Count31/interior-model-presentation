import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const [directory, output] = process.argv.slice(2);
assert(directory && output && path.extname(output).toLowerCase() === '.html', 'Usage: node export_offline.mjs projectDir output.html');
const root = realpathSync(directory);
const at = name => path.join(root, name);
const text = name => readFileSync(at(name), 'utf8');
const data = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const script = (id, value) => `<script id="${id}" type="application/json">${json(value)}</script>`;
const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif' };
function localFile(name) {
  assert(typeof name === 'string' && !/^[a-z][a-z\d+.-]*:|^[/\\]/i.test(name), `离线资源必须是项目内的相对路径：${name}`);
  const file = realpathSync(at(decodeURIComponent(name)));
  const relative = path.relative(root, file);
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), `离线资源超出项目目录：${name}`);
  return file;
}

const project = JSON.parse(text('data/project.json'));
const model = readFileSync(localFile(project.model));
assert(model.subarray(0, 4).toString() === 'glTF' && model.readUInt32LE(4) === 2, '离线版需要 GLB 2.0 模型');
const gltf = JSON.parse(model.subarray(20, 20 + model.readUInt32LE(12)).toString());
assert([...(gltf.buffers ?? []), ...(gltf.images ?? [])].every(item => !item.uri || item.uri.startsWith('data:')), '请将模型缓冲区和贴图打入 GLB 后再导出');
const caps = JSON.parse(readFileSync(localFile(project.caps), 'utf8'));
for (const plan of Object.values(project.plans ?? {})) {
  const bytes = readFileSync(localFile(plan.src));
  assert(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && bytes[25] === 6,
    `平面图须是带 RGBA 通道的 PNG：${plan.src}`);
  plan.src = data('image/png', bytes);
}
for (const room of project.rooms) {
  room.images = (room.images ?? []).map(item => {
    const image = typeof item === 'string' ? { src: item } : item;
    const file = localFile(image.src);
    const format = mime[path.extname(file).toLowerCase()];
    assert(format, `不支持内嵌此图片格式：${image.src}`);
    return { ...image, src: data(format, readFileSync(file)) };
  });
}

// Import maps keep the shipped ES modules intact, including their shared Three.js instance.
const lib = name => text(`lib/three/${name}`);
const imports = {
  three: lib('build/three.module.min.js').replaceAll(/(['"])\.\/three\.core\.min\.js\1/g, '$1three/core$1'),
  'three/core': lib('build/three.core.min.js'),
  'three/addons/controls/OrbitControls.js': lib('examples/jsm/controls/OrbitControls.js'),
  'three/addons/loaders/GLTFLoader.js': lib('examples/jsm/loaders/GLTFLoader.js').replace('../utils/BufferGeometryUtils.js', 'three/addons/utils/BufferGeometryUtils.js'),
  'three/addons/utils/BufferGeometryUtils.js': lib('examples/jsm/utils/BufferGeometryUtils.js'),
  'presentation': text('js/presentation.js'),
};
for (const [id, source] of Object.entries(imports)) imports[id] = data('text/javascript', source);
let html = text('index.html');
function replace(marker, value) {
  assert(html.includes(marker), `网页模板缺少导出标记：${marker}`);
  html = html.replace(marker, () => value);
}
const css = text('css/presentation.css');
assert(!/<\/style|(?:url\s*\(|@import)/i.test(css), '离线版的样式表须无外部资源');
replace('<link rel="stylesheet" href="css/presentation.css">', `<style>${css}</style>`);
const map = html.match(/<script type="importmap">[^<]+<\/script>/)?.[0];
assert(map, '网页模板缺少 import map');
replace(map, `<script type="importmap">${json({ imports })}</script>`);
const license = readFileSync(new URL('../node_modules/three/LICENSE', import.meta.url), 'utf8');
replace('<script type="module" src="js/presentation.js"></script>', [
  `<script type="text/plain" id="three-license">${license.replaceAll('<', '&lt;')}</script>`,
  script('embedded-project', project),
  script('embedded-caps', caps),
  `<script id="embedded-model" type="application/octet-stream">${model.toString('base64')}</script>`,
  '<script type="module">import "presentation";</script>',
].join('\n'));
assert(path.relative(at('index.html'), path.resolve(output)) !== '', '请另存为单文件，勿覆盖项目入口');
writeFileSync(output, html);
console.log(`单文件导出完成：${output}（${(Buffer.byteLength(html) / 2 ** 20).toFixed(1)} MiB）`);
