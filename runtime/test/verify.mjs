import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {openProject,saveProject} from '../src/project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {checkProjectContent,readProjectManifest} from '../../src/content-project.mjs';
import {editLayers} from '../../src/layers.mjs';
import {validateProject} from '../src/contract.mjs';
import {editProject} from '../src/edit.mjs';
import {compile,loadArt,starter,root,spec,base,sha} from './build.mjs';
import {tileB,tint,title,shared,artwork,audioScene} from './fixtures.mjs';

const qa = path.resolve(root,'../qa/vidbricks-components');
fs.mkdirSync(qa,{recursive:true});
const dir = fs.mkdtempSync(path.join(qa,'run-'));
console.log(dir);
const write = (file,data)=>fs.writeFileSync(path.join(dir,file),JSON.stringify(data,null,2)+'\n');
const report = {date:new Date().toISOString(),platform:[os.platform(),os.arch(),os.release(),process.version],
  git:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),shots:{},audio:{}};
const manifestName = 'remotion-agent-project.json', refineName = 'remotion-agent-refine.json';
for (const file of [manifestName,refineName,'public']) {
  fs.cpSync(path.join(starter,file),path.join(dir,file),{recursive:true});
}
const assets = new Map(['sunrise','night'].map(n=>['/artwork/'+n+'.svg',
  ['image/svg+xml',fs.readFileSync(path.join(dir,'public/artwork/'+n+'.svg'))]]));
const {default:registry} = await loadArt();
const script = await compile('test/preview.jsx',true);
const [scene] = spec.compositions;
const edit = (values,...ops)=>editProject(registry,spec,values,scene.id,18,ops).values;
const stored = openProject(dir,registry);
const color = (image,x)=>image.data.subarray((160*image.width+x)*4,(160*image.width+x)*4+3).toString('hex');
const frames = Array.from({length:scene.timing.duration},(_,i)=>i);

async function compare(name,values,expected,order=[18]) {
  const manifest = readProjectManifest(dir);
  checkProjectContent(dir,manifest);
  const hashes = [];
  let pixels;
  await withPage({script,job:{scene,manifest,values},assets},async({page,info})=>{
    report.browser = info.browser;
    if (name==='before') {
      const parameters = await page.evaluate(id=>window.showFields(id),tileB);
      assert.equal(parameters[0].key,'tint');
      assert.equal(await page.$eval('input',el=>el.type),'color');
      await page.evaluate(()=>window.showFields('scene:artwork'));
      await page.select('select','1');
      assert.deepEqual(await page.evaluate(()=>window.change),artwork);
      report.controlEdit = artwork;
    }
    for (const f of order) {
      let reference;
      for (const mode of ['jsx','tsx']) {
        const state = await page.evaluate((at,variant)=>window.seekFrame(at,variant),f,mode);
        const bytes = Buffer.from(await page.screenshot());
        const image = PNG.sync.read(bytes);
        const digest = sha(image.data);
        assert.equal(state.rows.length,10);
        assert.deepEqual([color(image,194),color(image,504),state.title,state.asset],
          [f<24?expected[0]:'fff2cc',...expected.slice(1)]);
        if (f===18) {
          pixels = image.data;
          fs.writeFileSync(path.join(dir,name+'-'+mode+'.png'),bytes);
          report.shots[name] = {colors:[color(image,194),color(image,504)],title:state.title,asset:state.asset,digest};
        }
        if (reference) {
          assert.deepEqual(state,reference.state,'时序或实例不同 '+f);
          assert.equal(digest,reference.digest,'像素不同 '+f);
          hashes.push({frame:f,rgba:digest,rows:sha(JSON.stringify(state.rows))});
        } else reference = {state,digest};
      }
    }
  });
  write(name+'-frames.json',hashes);
  return pixels;
}

const before = await compare('before',stored.values,['ffc45e','7fead8','设计展厅','/artwork/sunrise.svg']);
const isolated = edit(stored.values,tint('#ff5533'));
assert.deepEqual(isolated.layers[scene.id],{edits:{[tileB]:{props:{tint:'#ff5533'}}},components:{}});
saveProject(dir,registry,{revision:stored.revision,values:isolated});
const reopened = openProject(dir,registry);
assert.deepEqual(reopened.values,isolated);
const after = await compare('reopen',reopened.values,['ffc45e','ff5533','设计展厅','/artwork/sunrise.svg']);
let changed = 0;
for (let i=0;i<before.length;i+=4) if (before.readUInt32LE(i)!==after.readUInt32LE(i)) {
  const x=i/4%scene.width,y=Math.floor(i/4/scene.width);
  assert(x>=478 && x<530 && y>=137 && y<183,'第二张卡片以外出现变化');
  changed++;
}
assert(changed>0);
report.tileOnlyChangedPixels = changed;
fs.copyFileSync(path.join(dir,refineName),path.join(dir,'tile-only.json'));
const edited = edit(base,tint('#ff5533'),title);
await compare('title',edited,['ffc45e','ff5533',title.value,'/artwork/sunrise.svg']);
const next = edit(edited,shared('#224466'),artwork);
assert.throws(()=>saveProject(dir,registry,{revision:stored.revision,values:next}),/其他窗口/);
saveProject(dir,registry,{revision:reopened.revision,values:next});
assert.deepEqual(readRefinement(dir).values,next);
await compare('shared',readRefinement(dir).values,['224466','ff5533',title.value,'/artwork/night.svg'],frames);
report.matchedFrames = frames.length;

const sound = {...spec,compositions:[audioScene]};
fs.writeFileSync(path.join(dir,'public/tap.wav'),wave(Array.from({length:9600},(_,i)=>12000*Math.sin(i*2*Math.PI*880/48000))));
checkProjectContent(dir,sound);
const grow = editLayers(audioScene,base,{challenge:{out:177}});
for (const [name,values,first] of [
  ['extend',grow,166],['stretch',editLayers(audioScene,grow,{challenge:{timeMode:'stretch'}}),146],
  ['undo-shift',editLayers(audioScene,grow,{challenge:{shift:10}}),176],
  ['trim',editLayers(audioScene,grow,{fx:{in:53,opacity:40}}),168]
]) {
  await withPage({script,job:{scene:audioScene,manifest:sound,values}},async({page})=>{
    const results = await page.evaluate(async duration=>{
      const out = [];
      for (let f=0;f<duration;f++) {
        const old = await window.seekFrame(f,'jsx'), current = await window.seekFrame(f,'tsx');
        if (JSON.stringify(old)!==JSON.stringify(current)) throw Error('音效或时序不同 '+f);
        for (const cue of current.cues) out.push({f,...cue});
      }
      return out;
    },audioScene.duration);
    const trim = name==='trim'?2:0;
    assert.deepEqual(results,Array.from({length:6-trim},(_,i)=>({f:first+i,id:'fx',asset:'tap.wav',
      start:first,end:first+6-trim,trimBefore:trim,volume:trim?0.4:1})));
    report.audio[name]=results;
  });
}
assert.deepEqual(readRefinement(starter),{revision:stored.revision,values:stored.values});
assert.deepEqual(readProjectManifest(starter),spec);
report.starterUnchanged = true;
const versions = Object.fromEntries([...registry].map(([name,entry])=>[name,entry.version]));
const marked = {...spec,componentVersions:versions};
validateProject(registry,marked,next);
write(manifestName,marked);
assert.deepEqual(openProject(dir,registry).manifest,marked);
write('report.json',report);
console.log('通过',report.browser,changed,'pixels',report.matchedFrames,'frames',Object.keys(report.audio));
