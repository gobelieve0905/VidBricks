import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {PNG} from 'pngjs';
import {inspectAssets} from '../src/asset-analysis.mjs';
import {checkPositionProject} from '../src/position-check.mjs';
import {generationPrompt} from './legacy/generation-prompt.mjs';
import {legacyPlan,legacyRefine,legacyPackage} from '../src/legacy-identity.mjs';
import {migrateProject,scanProject} from '../src/migration.mjs';
import {chime} from './legacy/runtime/creation.mjs';

const composition='LayeredScene';
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks 技能 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'source');
  fs.cpSync(new URL('../starter/',import.meta.url),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  function check(...cases){
    fs.writeFileSync(path.join(root,'vidbricks-checks.json'),JSON.stringify(cases.map(row=>({composition,...row}))));
    const {verified=[],pending=[]}=checkPositionProject(root,{requireLayers:true,edits:true});
    assert.ok(verified.every(row=>!['move','text','props','asset','color'].includes(row.op)));
    return [...verified,...pending];
  }
  return {dir,root,check};
}
test('independent change requests use live editor validation and leave saved data intact',t=>{
  const {root,check}=fixture(t);
  const snapshot=()=>['vidbricks-project.json','vidbricks-refine.json'].map(f=>fs.readFileSync(path.join(root,f),'utf8'));
  const before=snapshot();
  const move={id:'cards:a',op:'move',value:[24,0],follows:['cards:a:tile','cards:a:disc'],unchanged:['scene:title']};
  const change={id:'cards:a:tile',op:'props',value:{tint:'#ff00ff'},unchanged:['cards:b:tile']};
  const asset={id:'scene:artwork',op:'asset',value:'artwork/night.svg'};
  const group={id:'cards:a',op:'group',value:move.follows};
  assert.equal(check(...Array.from({length:101},(_,i)=>({...move,value:[i+1,0]}))).length,101);
  assert.equal(check(move,change,asset,group,{id:'scene:title',op:'text',value:'新价格'}).length,5);
  assert.throws(()=>check({...move,unchanged:['cards:a:tile']}),/受保护/);
  assert.throws(()=>check({...move,follows:['cards:b']}),/未跟随/);
  assert.throws(()=>check({...change,value:{speed:2}}),/未开放/);
  assert.throws(()=>check({...asset,value:'missing.png'}),/验收失败/);
  assert.throws(()=>check({...group,value:['cards:b:disc']}),/未直接归入/);
  assert.deepEqual(snapshot(),before);
});
test('metadata stays local, respects path boundaries and paginates',t=>{
  const {root}=fixture(t);
  const dir=path.join(root,'public');
  const png=new PNG({width:3,height:5,fill:true});
  png.data[(2*3+1)*4+3]=255;
  fs.writeFileSync(path.join(dir,'portrait.png'),PNG.sync.write(png));
  fs.writeFileSync(path.join(dir,'cue.wav'),chime('pop'));
  fs.writeFileSync(path.join(dir,'unknown.mp4'),'not a movie');
  fs.symlinkSync(os.tmpdir(),path.join(dir,'escape'),'junction');
  const {assets,total}=inspectAssets(root);
  assert.equal(total,5);
  assert.deepEqual(inspectAssets(root,{offset:1,limit:2}).assets,assets.slice(1,3));
  assert.equal(assets.find(a=>a.kind==='audio').seconds,.5);
  assert.equal(assets.find(a=>a.kind==='video').seconds,undefined);
  assert.deepEqual(assets.find(a=>a.name==='night.svg').viewBox,[0,0,220,168]);
  assert.equal(assets.find(a=>a.name==='portrait.png').orientation,'portrait');
  assert.deepEqual(assets.find(a=>a.name==='portrait.png').visibleBox,[1,2,1,1]);
  assert(!JSON.stringify(assets).includes(root));
});
test('generation accepts a global grouping preference independently of local layer granularity',()=>{
  const prompt=generationPrompt('片尾按对象',{groupBy:'type',level:'L1',overrides:['杯子=L3']});
  assert(prompt.includes('按同类元素分组')&&prompt.includes('"杯子":"L3"')&&prompt.endsWith('片尾按对象'));
  assert.throws(()=>generationPrompt('x',{groupBy:'invalid'}),/group-by/);
});
test('renamed project pair migrates in a separate copy, including helper imports and unused source',async t=>{
  const {dir,root}=fixture(t);
  fs.renameSync(path.join(root,'vidbricks-project.json'),path.join(root,legacyPlan));
  fs.renameSync(path.join(root,'vidbricks-refine.json'),path.join(root,legacyRefine));
  fs.appendFileSync(path.join(root,'src/art.tsx'),"\nimport '"+legacyPackage+"/timing';\n");
  fs.writeFileSync(path.join(root,'src/unused.ts'),'// retain');
  const release=path.join(dir,'local.tgz'),copy=path.join(dir,'copy');
  fs.writeFileSync(release,'placeholder');
  const original=scanProject(root);
  assert.equal(original.status,'convertible');
  await migrateProject(root,copy,{release});
  assert.equal(scanProject(copy).status,'current');
  assert.deepEqual(scanProject(root),original);
  assert.equal(fs.readFileSync(path.join(copy,'src/unused.ts'),'utf8'),'// retain');
  assert(fs.readFileSync(path.join(copy,'src/art.tsx'),'utf8').includes('vidbricks/timing'));
  assert.deepEqual(fs.readFileSync(path.join(copy,'vidbricks-refine.json')),fs.readFileSync(path.join(root,legacyRefine)));
  assert(!fs.existsSync(path.join(copy,legacyPlan)));
});
