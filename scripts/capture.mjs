import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import puppeteer from 'puppeteer-core';
const [url,out]=process.argv.slice(2);assert(url&&out,'Usage: node capture.mjs URL screenshotsDir');fs.mkdirSync(out,{recursive:true});
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu','--enable-unsafe-swiftshader'],defaultViewport:{width:1600,height:1000,deviceScaleFactor:1}});
const issues=[];try{const page=await browser.newPage();page.on('pageerror',e=>issues.push(e.message));page.on('console',m=>{if(m.type()==='error'||m.type()==='warning'&&/WebGL|shader|GL_/i.test(m.text()))issues.push(m.text());});page.on('requestfailed',r=>issues.push('requestfailed '+r.url()+' '+r.failure()?.errorText));await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForFunction(()=>window.__presentation?.ready||window.__presentation?.state.error,{timeout:120000});assert.equal(await page.evaluate(()=>window.__presentation.state.error),null);const run=async(name,fn)=>{if(fn)await page.evaluate(fn);await page.evaluate(()=>window.__presentation.settle());await new Promise(r=>setTimeout(r,300));await page.screenshot({path:path.join(out,name)});console.log('captured',name);};
await run('01-overview.png');
 await run('05-night.png',()=>window.__presentation.setNight(true));
 await page.evaluate(()=>window.__presentation.setNight(false));
 const levels=await page.$$eval('[data-level]',nodes=>nodes.map(node=>node.dataset.level));
 if(levels.length)await run('06-exploded.png',()=>window.__presentation.toggleExplosion());
 for(const level of levels.length?levels:[null]){
  const prefix=level?encodeURIComponent(level)+'-':'';
  if(level){await page.evaluate(id=>window.__presentation.selectLevel(id),level);await run(prefix+'overview.png');}
  const hoverId=await page.evaluate(()=>window.__presentation.rooms.find(r=>r.id==='living')?.id??window.__presentation.rooms[0]?.id);
  if(hoverId){await page.evaluate(id=>window.__presentation.hoverRoom(id),hoverId);await run(prefix+'02-hover-'+encodeURIComponent(hoverId)+'.png');}
  await run(prefix+'03-color-overview.png',()=>{window.__presentation.hoverRoom(null);window.__presentation.setColorMode(true);});
  await run(prefix+'04-top.png',()=>{window.__presentation.setColorMode(false);window.__presentation.setView('top');});
  for(const id of await page.evaluate(()=>window.__presentation.rooms.map(r=>r.id))){await page.evaluate(roomId=>window.__presentation.selectRoom(roomId),id);await run('room-'+encodeURIComponent(id)+'.png');}
 }
 await page.evaluate(()=>{window.__presentation.selectRoom(null);window.__presentation.selectLevel(null);window.__presentation.setColorMode(false);});await page.evaluate(()=>window.__presentation.settle());const report=await page.evaluate(()=>({state:window.__presentation.state,diagnostics:window.__presentation.diagnostics,draw:window.__presentation.renderer.info.render,memory:window.__presentation.renderer.info.memory}));
 fs.writeFileSync(path.join(out,'validation.json'),JSON.stringify({url,...report,issues},null,2));assert.equal(issues.length,0,issues.join('\n'));console.log(JSON.stringify({diagnostics:report.diagnostics,issues}));
}finally{await browser.close();}
