import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const [url, out] = process.argv.slice(2);
assert(url && out, 'Usage: node check_viewer.mjs URL screenshotsDir');
await mkdir(out,{recursive:true});
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--disable-gpu', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1400, height: 900 },
});
const issues = [], checks = [];
const standalone = new URL(url).protocol === 'file:';
async function open(page) {
  if (standalone) {
    await page.setOfflineMode(true);
    page.on('request', r => { if (/^https?:/.test(r.url())) issues.push(`Unexpected network request: ${r.url()}`); });
  }
  page.on('pageerror', e => issues.push(e.message));
  page.on('requestfailed', r => issues.push(`${r.url()}: ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) issues.push(`${r.status()} ${r.url()}`); });
  page.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning' && /shader|WebGL/i.test(m.text()) && !/GPU stall due to ReadPixels/.test(m.text())) issues.push(m.text());
  });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__presentation?.ready || window.__presentation?.state.error, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.__presentation.state.error), null);
}
try {
  const page = await browser.newPage();
  await open(page);
  const inspect = () => page.evaluate(() => {
    const api = window.__presentation;
    const caps = api.scene.getObjectByName('black-section-caps');
    const solids = [], overlays = [], glass = [], modelMaterials = [];
    api.scene.traverse(o => {
      const kind = o.userData.presentation?.kind;
      if (kind === 'wall' || kind === 'door') solids.push(o);
      if (kind === 'glass') glass.push(o);
       if (kind) modelMaterials.push(o.material,...o.children.filter(c=>c.isLineSegments).map(c=>c.material));
      if (o.name.startsWith('near-wall:')) overlays.push(o);
    });
    return {
      room: api.state.roomId, cut: solids[0]?.material.uniforms.uCut.value, caps: caps.visible,
      view: api.state.view, color: api.state.colorMode,
       cutIsShared: modelMaterials.every(m=>m.uniforms.uCut===solids[0]?.material.uniforms.uCut&&m.uniforms.uCutY===solids[0]?.material.uniforms.uCutY),
      overlays: overlays.length, visibleOverlays: overlays.filter(o => o.visible).length,
      solidDepth: solids.every(o => o.material.depthWrite && !o.material.transparent),
      overlayBlend: overlays.every(o => !o.material.depthWrite && o.material.transparent),
      glassIndependent: glass.every(o => o.material.transparent && o.material.uniforms.uWall.value === 0),
    };
  });
  const overview = await inspect();
  assert(overview.overlays > 0);
  assert.equal(overview.visibleOverlays, 0);
  assert.equal(overview.cut, 1);
  assert(overview.cutIsShared && overview.caps && overview.solidDepth && overview.overlayBlend && overview.glassIndependent);
  assert.equal(await page.$('#ceiling-button'),null);
  assert(await page.evaluate(()=>!('setCeilingVisible' in window.__presentation)));
  checks.push('overview cut, caps, material passes and no ceiling control');

  const daylight = await page.evaluate(() => window.__presentation.scene.background.getHexString());
  const sampleModel = () => page.evaluate(() => {
    const api=window.__presentation;
    api.settle();
    const tile=document.createElement('canvas');tile.width=96;tile.height=64;
    const ctx=tile.getContext('2d');ctx.drawImage(api.renderer.domElement,0,0,tile.width,tile.height);
    return [...ctx.getImageData(0,0,tile.width,tile.height).data];
  });
  const dayPixels=await sampleModel();
  await page.click('#night-button');
  assert(await page.evaluate(() => {
    const api=window.__presentation;
    const mesh=api.scene.getObjectByName('project-model').children.find(o=>o.material?.uniforms?.uNight);
    return api.state.night && document.documentElement.dataset.look==='night' && mesh?.material.uniforms.uNight.value===1;
  }));
  assert.notEqual(await page.evaluate(() => window.__presentation.scene.background.getHexString()),daylight);
  await page.evaluate(()=>window.__presentation.settle());
  await page.screenshot({path:`${out}/night-overview.png`});
  const savedLamps=await page.evaluate(() => {
    const group=window.__presentation.scene.getObjectByName('project-model');
    const uniforms=group.children.find(o=>o.material?.uniforms?.uLampColor)?.material.uniforms;
    if(!uniforms)return [];
    return uniforms.uLampColor.value.map(color=>{const rgb=color.toArray().slice(0,3);color.x=color.y=color.z=0;return rgb;});
  });
  if(savedLamps.length){
    const unlitPixels=await sampleModel();
    await page.evaluate(saved=>{
      const group=window.__presentation.scene.getObjectByName('project-model');
      const lamps=group.children.find(o=>o.material?.uniforms?.uLampColor).material.uniforms.uLampColor.value;
      lamps.forEach((c,i)=>c.set(...saved[i],c.w));
    },savedLamps);
    const litPixels=await sampleModel();
    let lit=0,unchanged=0;
    for(let i=0;i<litPixels.length;i+=4){
      const r=litPixels[i]-unlitPixels[i],g=litPixels[i+1]-unlitPixels[i+1],b=litPixels[i+2]-unlitPixels[i+2];
      if(r>12&&r>b+8)lit++;
      if(Math.abs(r)+Math.abs(g)+Math.abs(b)<=2)unchanged++;
    }
    assert(lit>=50&&unchanged>=100,{lit,unchanged});
    checks.push('room lights brighten localized model pixels');
  }else if(process.env.PREVIEW_REQUIRE_ROOM_LIGHTS==='1')assert.fail('Expected room lights');
  await page.click('#night-button');
  assert.deepEqual(await sampleModel(),dayPixels);
  assert.equal(await page.evaluate(() => window.__presentation.scene.background.getHexString()),daylight);
  checks.push('day/night changes scene shading and restores daylight');

  const ids = await page.evaluate(() => window.__presentation.rooms.map(r => r.id));
  assert(ids.length > 0);
  for (const id of ids) {
    await page.click('#top-button');
    const point = await page.evaluate(async id => {
      const { Vector3 } = await import('three');
      const { pointInPolygon } = await import(document.getElementById('embedded-project') ? 'presentation' : new URL('js/presentation.js', location.href).href);
      const api = window.__presentation;
      api.settle();
      const room = api.rooms.find(r => r.id === id);
      const xs = room.polygon.map(p => p[0]), zs = room.polygon.map(p => p[1]);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      const rect = api.renderer.domElement.getBoundingClientRect();
      for (const t of [.5, .3, .7, .15, .85]) for (const u of [.5, .3, .7, .15, .85]) {
        const p = [x0 + t * (x1 - x0), z0 + u * (z1 - z0)];
        if (!pointInPolygon(p, room.polygon) || api.rooms.some(other => other.id !== id && pointInPolygon(p, other.polygon))) continue;
        const ndc = new Vector3(p[0], api.lastFrameBounds.min[1], p[1]).project(api.camera);
        return { x: rect.left + (.5 + ndc.x / 2) * rect.width, y: rect.top + (.5 - ndc.y / 2) * rect.height };
      }
      throw Error(`No unambiguous point for ${id}`);
    }, id);
    await page.mouse.move(point.x, point.y);
    await page.waitForFunction(id => window.__presentation.state.hoverId === id, { timeout: 8000 }, id);
    await page.mouse.click(point.x, point.y);
    const selected = await inspect();
    assert.equal(selected.room, id);
    assert.equal(selected.cut, 0);
    assert.equal(selected.visibleOverlays, selected.overlays);
    assert(!selected.caps && selected.solidDepth && selected.overlayBlend && selected.glassIndependent);
    const renderCard = await page.$('#image-list .image-button');
    if (renderCard) {
      await renderCard.click();
      await page.waitForFunction(() => !document.getElementById('photo-view').hidden && document.getElementById('room-photo').naturalWidth > 0 && document.getElementById('mini-model').naturalWidth > 0);
      const image = await page.evaluate(() => {
        const photo = document.getElementById('room-photo'), mini = document.getElementById('mini-model');
        const box = photo.getBoundingClientRect(), sidebar = document.getElementById('sidebar').getBoundingClientRect();
        const names = [...document.querySelectorAll('.material-name')].map(el => el.getBoundingClientRect());
        const thumbnail = document.createElement('canvas');
        thumbnail.width = thumbnail.height = 32;
        const ctx = thumbnail.getContext('2d');
        ctx.drawImage(mini, 0, 0, 32, 32);
        const colors = new Set(new Uint32Array(ctx.getImageData(0, 0, 32, 32).data.buffer));
        return {
          width: box.width / innerWidth, height: box.height / innerHeight, photoLeftOfSidebar: box.right <= sidebar.left,
          miniVisible: mini.getBoundingClientRect().height > 90 && colors.size > 10,
          namesVisible: names.every(r => r.height > 0 && r.top >= 0 && r.bottom <= innerHeight), materials: names.length,
        };
      });
      assert(image.width >= .64 && image.height >= .8 && image.photoLeftOfSidebar && image.miniVisible, JSON.stringify(image));
      if (process.env.PREVIEW_REQUIRE_ROOM_IMAGES === '1') assert(image.materials === 5 && image.namesVisible, JSON.stringify(image));
      const zoomLevel = () => page.$eval('#photo-zoom-reset', el => el.textContent);
      assert.equal(await zoomLevel(), '100%');
      if (id === ids[0]) {
        await page.screenshot({path:`${out}/room-photo-layout.png`});
        await page.click('#photo-zoom-in');
        assert.equal(await zoomLevel(), '125%');
        const box = await (await page.$('.photo-stage')).boundingBox();
        const point = [box.x + box.width / 2, box.y + box.height / 2];
        await page.mouse.move(...point);
        await page.mouse.wheel({deltaY:-150});
        await page.waitForFunction(() => parseInt(document.querySelector('#photo-zoom-reset').textContent, 10)>125);
        const transform = () => page.$eval('#room-photo', el => getComputedStyle(el).transform);
        const before = await transform();
        await page.mouse.down();
        await page.mouse.move(point[0],point[1]+70,{steps:4});
        await page.mouse.up();
        assert.notEqual(await transform(),before);
        await page.click('#photo-zoom-out');
        assert.equal(await zoomLevel(),'115%');
        await page.click('#photo-zoom-reset');
        assert.equal(await zoomLevel(),'100%');
        assert.equal(await transform(),'matrix(1, 0, 0, 1, 0, 0)');
        assert(await page.$eval('#photo-zoom-out', el => el.disabled));
        checks.push('photo buttons, wheel, drag and reset');
      }
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.getElementById('photo-view').hidden && !document.getElementById('viewport').hidden);
      assert.equal((await inspect()).room, id);
      checks.push(`inline photo, visible model thumbnail and materials: ${id}`);
    } else assert.notEqual(process.env.PREVIEW_REQUIRE_ROOM_IMAGES, '1', `Missing rendering: ${id}`);
    await page.click('#return-button');
    assert.deepEqual(await inspect(), overview);
    checks.push(`pointer hover, click and return: ${id}`);
  }
  await page.click('#color-button');
  assert((await inspect()).color);
  await page.click('#color-button');
  assert.deepEqual(await inspect(), overview);
  await page.evaluate(() => window.__presentation.settle());
  const count = await page.evaluate(() => window.__presentation.diagnostics.renderCount);
  await new Promise(resolve => setTimeout(resolve, 750));
  assert.equal(await page.evaluate(() => window.__presentation.diagnostics.renderCount), count);
  checks.push('color toggle; idle draws stay unchanged');

  const mobile = await browser.newPage();
  await mobile.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await open(mobile);
  await mobile.tap('.room-button');
  assert.equal(await mobile.evaluate(() => window.__presentation.state.roomId), ids[0]);
  await mobile.screenshot({ path: `${out}/05-mobile.png` });
  if (await mobile.$('#image-list .image-button')) {
    await mobile.tap('#image-list .image-button');
    await mobile.waitForFunction(() => !document.getElementById('photo-view').hidden && document.getElementById('room-photo').naturalWidth > 0);
    assert(await mobile.evaluate(() => {
      const photo = document.getElementById('photo-view').getBoundingClientRect();
      const sidebar = document.getElementById('sidebar').getBoundingClientRect();
      return photo.width >= innerWidth * .95 && sidebar.top >= photo.bottom;
    }));
    await mobile.tap('#photo-zoom-in');
    assert.equal(await mobile.$eval('#photo-zoom-reset', el => el.textContent), '125%');
    await mobile.tap('#photo-zoom-out');
    assert.equal(await mobile.$eval('#photo-zoom-reset', el => el.textContent), '100%');
    await mobile.tap('#return-to-model');
    assert.equal(await mobile.evaluate(() => document.getElementById('photo-view').hidden), true);
    checks.push('mobile touch switches between photo and model on the room page');
  }
  await mobile.tap('#return-button');
  assert.equal(await mobile.evaluate(() => window.__presentation.state.roomId), null);
  await mobile.tap('#top-button');
  assert.equal(await mobile.evaluate(() => window.__presentation.state.view), 'top');
  checks.push('mobile touch room, return, and toolbar');
  assert.equal(issues.length, 0, issues.join('\n'));
  await writeFile(`${out}/interaction-check.json`, JSON.stringify({ checks, issues }, null, 2));
  console.log(JSON.stringify({ checks, issues }));
} finally {
  await browser.close();
}
