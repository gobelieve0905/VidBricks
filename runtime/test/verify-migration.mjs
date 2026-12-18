import {legacyEngine} from '../../src/legacy-identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {PNG} from 'pngjs';
import {copyLegacyFixture} from './legacy-fixture.mjs';
import {compile,root,spec,base,sha} from './build.mjs';
import {audioScene} from './fixtures.mjs';
import {prepare} from '../host.mjs';
import {mixAudio} from '../audio.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {scanProject} from '../../src/migration.mjs';
import {validateProject} from '../src/contract.mjs';

const repo=path.dirname(root);
const parent=path.join(repo,'qa/vidbricks-final');
fs.mkdirSync(parent,{recursive:true});
const out=fs.mkdtempSync(path.join(parent,'migration-'));
console.log(out);
const source=path.join(out,'原件'),directory=path.join(out,'迁移 副本');
const save=(name,value)=>fs.writeFileSync(path.join(out,name),JSON.stringify(value,null,2)+'\n');
const record={date:new Date().toISOString(),platform:process.platform+'-'+process.arch,baseline:'保留的旧样板 JSX 与 AgentSfx 适配，并未安装旧引擎'};
copyLegacyFixture(source);
const [scene]=spec.compositions;
const sound={...audioScene,layerEntry:scene.layerEntry,objects:audioScene.objects.map(row=>row.audio?row:{...row,scalable:true})};
const manifest={...spec,compositions:[scene,sound]};
const values={...base,content:{'scene:title':{text:'夏日特惠'},'scene:artwork':{asset:'artwork/night.svg'}},
  layers:{LayeredScene:{edits:{'cards:b:tile':{props:{tint:'#ff5533'}}},components:{Tile:{tint:'#224466'}}},
    Sound:{edits:{challenge:{out:177}},components:{}}}};
const tap=Int16Array.from({length:9600},(_,i)=>12000*Math.sin(i*2*Math.PI*880/48000));
const sourceAudio=wave(Int16Array.from({length:tap.length*2},(_,i)=>tap[i>>1]),2);
fs.writeFileSync(path.join(source,'public/tap.wav'),sourceAudio);
save('原件/vidbricks-project.json',manifest);
save('原件/vidbricks-refine.json',values);
const before=scanProject(source);
assert.equal(before.status,'convertible');
const cli=path.join(repo,'bin.mjs');
const env={...process.env,npm_config_offline:'true',npm_config_loglevel:'silent'};
execFileSync(process.execPath,[cli,'migrate',directory],{cwd:source,env});
const command=process.platform==='win32'?'npm.cmd':'npm';
const run=args=>execFileSync(command,args,{cwd:directory,env,shell:process.platform==='win32',encoding:'utf8'});
run(['ci','--offline','--ignore-scripts','--no-audit','--no-fund']);
const tree=run(['ls','--all','--json']);
assert(!new RegExp(String.raw`"(?:${legacyEngine}|@${legacyEngine}/[^"]+)":`).test(tree));
fs.writeFileSync(path.join(out,'installed.json'),tree);
record.installCheck=run(['run','check']);
const saved=await prepare({directory}),reopened=await prepare({directory});
assert.deepEqual(saved.job,reopened.job);
assert.deepEqual(saved.job.values,values);
assert.deepEqual(scanProject(source),before);
assert.equal(scanProject(directory).status,'current');
const script=await compile('test/preview.jsx',true);
const origAssets=new Map([...saved.assets].map(([key,v])=>[key.replace('/assets/','/'),v]));
const hashes=[];
const legacyJob=part=>({scene:part,manifest:{...manifest,compositions:[part]},
  values:{...values,content:part===scene?values.content:{},layers:{[part.id]:values.layers[part.id]}}});
const current=validateProject(saved.registry,saved.job.manifest,values).get(scene.id);
await withPage({script,job:legacyJob(scene),assets:origAssets},async({page})=>{
  for(let f=0;f<scene.timing.duration;f++){
    const old=await page.evaluate(at=>window.seekFrame(at,'jsx'),f);
    const rowData=current.frame(f).rows.map(({id,source,family,time,visible,alpha,cutIn,cutOut,props,motion})=>
      ({id,source,family,time,visible,alpha,cutIn,cutOut,props,motion}));
    assert.deepEqual(old.rows,JSON.parse(JSON.stringify(rowData)));
    const image=Buffer.from(await page.screenshot());
    hashes.push(sha(PNG.sync.read(image).data));
    if(f===18)fs.writeFileSync(path.join(out,'original.png'),image);
  }
});
await withPage(saved,async({page,info})=>{
  record.browser=info.browser;
  for(let f=0;f<hashes.length;f++) {
    await page.evaluate(at=>window.seekFrame(at),f);
    const image=Buffer.from(await page.screenshot());
    assert.equal(sha(PNG.sync.read(image).data),hashes[f],'第 '+f+' 帧画面不同');
    if(f===18)fs.writeFileSync(path.join(out,'converted.png'),image);
  }
});
save('hashes.json',hashes);
record.rgbaAndTimingFrames=hashes.length;
const audio=await prepare({directory,id:sound.id});
const track=validateProject(audio.registry,audio.job.manifest,values).get(sound.id);
const attacks=[];
await withPage({script,job:legacyJob(sound)},async({page})=>{
  const original=await page.evaluate(async n=>{
    const out=[];
    for(let f=0;f<n;f++)out.push((await window.seekFrame(f,'jsx')).cues);
    return out;
  },sound.duration);
  for(let f=0;f<original.length;f++) {
    assert.deepEqual(track.frame(f).cues,original[f]);
    if(original[f].length)attacks.push(f);
  }
});
const samples=await mixAudio(audio);
const expected=new Int16Array(sound.duration*1600*2);
expected.set(new Int16Array(sourceAudio.buffer,sourceAudio.byteOffset+44,tap.length*2),attacks[0]*3200);
assert(wave(samples,2).equals(wave(expected,2)));
fs.writeFileSync(path.join(out,'migration.wav'),wave(samples,2));
record.audio={cueFrames:attacks,checkedFrames:sound.duration,matchingPcmFrames:samples.length/2,subjective:'待试听'};
record.sourceUnchanged=true;
record.reopen=true;
save('report.json',record);
console.log(record);
