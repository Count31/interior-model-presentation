import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const [url]=process.argv.slice(2);
assert(url,'Usage: node check_levels.mjs url');
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu','--enable-unsafe-swiftshader'],defaultViewport:{width:1450,height:950}});
try{
 const page=await browser.newPage(),issues=[];
 page.on('pageerror',e=>issues.push(e.message));
 page.on('console',m=>{if(m.type()==='error')issues.push(m.text());});
 page.on('requestfailed',r=>issues.push(r.failure()?.errorText));
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 if(new URL(url).protocol==='file:')await page.setOfflineMode(true);
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.__presentation?.ready||window.__presentation?.state.error);
 const state=()=>page.evaluate(()=>{
  const a=window.__presentation;
  const floors=a.scene.getObjectByName('project-model').children.filter(o=>o.name.startsWith('level:'));
  const floorInfo=floors.map(f=>{const wall=f.children.find(o=>o.userData.presentation?.kind==='wall');const cabinet=f.getObjectByName(f.name.slice(6)+'-cabinet');return {cabinetCut:cabinet?.material.uniforms.uCut.value,cabinetCutY:cabinet?.material.uniforms.uCutY.value,id:f.name.slice(6),y:f.position.y,visible:f.visible,cap:f.getObjectByName('section-caps:'+f.name.slice(6)).visible,cutY:wall.material.uniforms.uCutY.value,cut:wall.material.uniforms.uCut.value,lampOffset:wall.material.uniforms.uLampOffset?.value,ceiling:f.children.find(o=>o.userData.presentation?.kind==='ceiling')?.visible};});
  return {error:a.state.error,room:a.state.roomId,level:a.state.levelId,exploded:a.state.exploded,building:!document.querySelector('#level-index').hidden,rooms:a.rooms.map(r=>r.id),floors:floorInfo,view:a.state.view};
 });
 const full=await state();
 assert.equal(await page.$('#ceiling-button'),null);
 assert(full.floors.every(f=>f.ceiling===true));
 await page.click('#top-button');assert((await state()).floors.every(f=>f.ceiling===false));
 await page.click('#overview-button');assert.deepEqual(await state(),full);
 assert.equal(full.error,null);assert(full.building);assert.deepEqual(full.rooms,[]);assert(full.floors.every(f=>f.y===0&&f.visible&&!f.cap&&!f.cut));
 await page.click('#explode-button');
 const exploded=await state();assert(exploded.exploded&&exploded.floors[1].y>0);assert(exploded.floors.every(f=>f.visible&&!f.cap&&!f.cut&&f.ceiling===false));
 assert(exploded.floors.every(f=>f.lampOffset===f.y));
 await page.click('#night-button');
 await page.evaluate(()=>window.__presentation.settle());
 assert(await page.evaluate(()=>window.__presentation.state.night));
 await page.click('#night-button');
 assert(Math.abs(exploded.floors[1].cutY-4.8-exploded.floors[1].y)<1e-8);
 const point=await page.evaluate(async()=>{
  const {Vector3}=await import('three');const a=window.__presentation;a.settle();
  const upper=a.scene.getObjectByName('level:two');
  const p=new Vector3(.4,3.3+upper.position.y+3.0,2.2).project(a.camera);
  const box=a.renderer.domElement.getBoundingClientRect();return [box.left+(p.x+1)*box.width/2,box.top+(1-p.y)*box.height/2];
 });
 await page.mouse.click(...point);
 let selected=await state();assert.equal(selected.level,'two');assert.deepEqual(selected.rooms,['two-room']);assert(!selected.floors[0].visible&&selected.floors[1].visible);assert(selected.floors.every(f=>f.y===0&&!f.ceiling));assert(selected.floors[1].cap&&selected.floors[1].cut===1);
  assert.equal(selected.floors[1].cabinetCut,1);assert(Math.abs(selected.floors[1].cabinetCutY-4.8)<1e-8);
 await page.click('[data-room="two-room"]');selected=await state();assert.equal(selected.room,'two-room');assert(selected.floors.every(f=>!f.cap&&!f.cut&&!f.cabinetCut));
 await page.click('#return-button');assert.equal((await state()).level,'two');assert.equal((await state()).room,null);
 await page.click('#return-button');assert.deepEqual(await state(),exploded);
 await page.click('#top-button');assert.equal((await state()).view,'top');assert.equal(await page.$eval('#explode-button',b=>b.getAttribute('aria-pressed')),'true');
 await page.click('#explode-button');assert.deepEqual(await state(),full);
 await page.click('[data-level="one"]');assert.deepEqual((await state()).rooms,['one-room']);
 await page.keyboard.press('Escape');assert.deepEqual(await state(),full);
 assert.deepEqual(issues,[]);
 console.log('PASS full building, exploded cut planes, canvas floor picking, scoped rooms, and back navigation');
} finally {await browser.close();}
