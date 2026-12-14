import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {SIMPLIFY_THRESHOLD,structureHint} from './simplify_furniture.mjs';
const [a,b,output]=process.argv.slice(2);assert(a&&b,'Usage: node check_simplification.mjs before-import.json after-import.json [report.json]');
const A=JSON.parse(fs.readFileSync(a)),B=JSON.parse(fs.readFileSync(b));const bm=new Map(B.meshes.map(m=>[m.name,m]));const errors=[];const changes=[];
 const omitted=new Set(B.omittedCeilings??[]);
 for(const name of omitted)if(bm.has(name))errors.push('ceiling still exported '+name);
for(const m of A.meshes){if(m.added)continue;const n=bm.get(m.name);if(!n){if(!omitted.has(m.name)||m.kind!=='ceiling'||structureHint.test(m.name))errors.push('missing '+m.name);continue;}const protect=m.triangles<=SIMPLIFY_THRESHOLD||m.protectedGeometry||n.protectedGeometry||
  (m.kind && m.kind!=='furniture')||n.kind!=='furniture'||[m.name,...m.materials??[],...m.sourceMaterials??[]].some(v=>structureHint.test(v));
 if(protect && (n.triangles!==m.triangles || n.proxy))errors.push('protected mesh changed '+m.name);
 const normalize=(p,R)=>p.map((v,i)=>v-(R.offset?.[i]||0));const amin=normalize(m.min,A),amax=normalize(m.max,A),bmin=normalize(n.min,B),bmax=normalize(n.max,B);const delta=Math.max(...amin.map((v,i)=>Math.abs(v-bmin[i])),...amax.map((v,i)=>Math.abs(v-bmax[i])));changes.push({name:m.name,boundsDeltaM:delta,before:m.triangles,after:n.triangles});if(delta>.025)errors.push(m.name+' bounds changed '+delta.toFixed(5)+'m');}
// Compare the source meshes; supplements may differ between project revisions.
const sourceTriangles=R=>R.meshes.filter(m=>!m.added).reduce((sum,m)=>{assert(Number.isInteger(m.triangles)&&m.triangles>=0,'Invalid triangle count: '+m.name);return sum+m.triangles;},0);
const before=sourceTriangles(A),after=sourceTriangles(B);assert(before>0,'Before report has no source triangles');
const report={triangleScope:'source meshes only (added meshes excluded; omitted ceiling meshes counted only before export)',omittedCeilings:[...omitted],beforeTriangles:before,afterTriangles:after,reductionPercent:(1-after/before)*100,errors,changes};
const reportPath=output||path.resolve(path.dirname(b),'../debug/simplification-validation.json');fs.mkdirSync(path.dirname(reportPath),{recursive:true});fs.writeFileSync(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify({before,after,reduction:report.reductionPercent,errors}));assert.equal(errors.length,0);
