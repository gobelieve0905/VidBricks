import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {positionPreview,subscribeToPositionDraft} from '../src/position.mjs';
import {checkPositionProject} from '../src/position-check.mjs';
import {contentValue,setContentValue,validateContentDefinition,validateContentOverrides} from '../src/content.mjs';
import {readRefinement,saveRefinement,validateRefinement} from '../src/refine-store.mjs';
import {applyRefineOperations} from '../src/refine-operations.mjs';
import {eventFrame} from '../src/timing.mjs';

const manifest={positionVersion:2,contentVersion:1,timingVersion:1,entry:'src/index.jsx',compositions:[{
 id:'Card',width:320,height:180,objects:[
  {id:'scene:title',name:'标题',component:'Text',pivot:[160,35],scalable:true,content:{text:'默认标题',color:'#ffffff'}},
  {id:'scene:art',name:'插画',component:'Image',pivot:[160,110],scalable:true,content:{asset:{kind:'image',default:'images/first.svg',options:[{name:'第一张',path:'images/first.svg'},{name:'第二张',path:'images/second.png'}]}}},
  {id:'scene:backdrop',name:'底景',component:'Shape',pivot:[160,90],scalable:true},
 ],timing:{duration:100000,events:[{id:'scene:title:in',name:'标题入场',base:24,min:0,max:99999}]},
}]};
const fixture=()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'remotion-content-fixture-'));
 fs.mkdirSync(path.join(root,'src'));fs.writeFileSync(path.join(root,'src/index.jsx'),'export default null;');
 for(const file of manifest.compositions[0].objects[1].content.asset.options){const target=path.join(root,'public',file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,`<svg>${file.name}</svg>`);}
 fs.writeFileSync(path.join(root,'remotion-agent-project.json'),JSON.stringify(manifest));
 fs.writeFileSync(path.join(root,'remotion-agent-refine.json'),JSON.stringify({positions:{},landings:{},scales:{},timing:{}}));
 return root;
};

test('content definitions reject unsafe or unavailable media and validate packaged assets',t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 assert.equal(checkPositionProject(root).content,2);
 assert.throws(()=>validateContentDefinition({asset:{kind:'image',default:'../x.png',options:[{name:'x',path:'../x.png'}]}}),/无效/);
 assert.throws(()=>validateContentDefinition({asset:{kind:'image',default:'https://example.com/a.png',options:[{name:'x',path:'https://example.com/a.png'}]}}),/无效/);
 fs.unlinkSync(path.join(root,'public/images/second.png'));
 assert.throws(()=>checkPositionProject(root),/找不到工程素材/);
});

test('custom asset directories are checked without following symlinks',t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const directory=value=>fs.writeFileSync(path.join(root,'remotion-agent-project.json'),JSON.stringify({...manifest,publicDir:value}));
 directory('../public');assert.throws(()=>checkPositionProject(root),/相对路径/);
 fs.renameSync(path.join(root,'public'),path.join(root,'media'));
 directory('media');assert.equal(checkPositionProject(root).content,2);
 fs.symlinkSync(path.join(root,'media'),path.join(root,'linked'),'junction');
 directory('linked');assert.throws(()=>checkPositionProject(root),/符号链接/);
});

test('text, color and asset edits validate against declaration and save with legacy data',t=>{
 const root=fixture();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const state=readRefinement(root);
 const values={...state.values,landings:{legacy:3},content:{'scene:title':{text:'今晚开幕',color:'#f5c69a'},'scene:art':{asset:'images/second.png'}}};
 const saved=saveRefinement(root,{...state,values});
 assert.equal(saved.values.landings.legacy,3);
 assert.equal(readRefinement(root).values.content['scene:title'].text,'今晚开幕');
 assert.throws(()=>saveRefinement(root,{...saved,values:{...saved.values,content:{unknown:{text:'x'}}}}),/未声明/);
 assert.throws(()=>validateContentOverrides({'scene:art':{asset:'https://example.com/a.png'}},new Map(manifest.compositions[0].objects.map(o=>[o.id,o]))),/内容参数无效/);
});

test('restoring content defaults removes overrides without creating prototype keys',()=>{
 const title=manifest.compositions[0].objects[0];
 let values=validateRefinement({positions:{},landings:{},content:{}});
 values=setContentValue(values,title,'text','改过的标题');
 assert.equal(contentValue(values,title,'text'),'改过的标题');
 values=setContentValue(values,title,'text',null);
 assert.equal(contentValue(values,title,'text'),'默认标题');
 const odd={...title,id:'constructor'};
 const other=setContentValue(values,odd,'text','安全');
 assert.equal(Object.hasOwn(other.content,'constructor'),true);
 assert.equal(Object.getPrototypeOf(other.content),Object.prototype);
});

test('structured AI operation batch is atomic and preserves its input draft',()=>{
 const scene=manifest.compositions[0];
 const base={positions:{},landings:{},scales:{},timing:{}};
 const batch=applyRefineOperations(base,[
  {op:'text',id:'scene:title',value:'开幕日'},
  {op:'color',id:'scene:title',value:'#ffcc00'},
  {op:'asset',id:'scene:art',value:'images/second.png'},
  {op:'move',id:'scene:backdrop',value:[12,-5]},
  {op:'frame',id:'scene:title:in',value:1212},
 ],{objects:scene.objects,events:scene.timing.events,positionVersion:2});
 const preview=validateRefinement(batch.values);
 assert.equal(contentValue(preview,scene.objects[0],'text'),'开幕日');
 assert.equal(contentValue(preview,scene.objects[1],'asset'),'images/second.png');
 assert.equal(eventFrame(preview,scene.timing.events[0]),1212);
 assert.equal(batch.changes.length,5);
 assert.deepEqual(base,{positions:{},landings:{},scales:{},timing:{}});
 assert.throws(()=>applyRefineOperations(base,[{op:'text',id:'scene:title',value:'ok'},{op:'asset',id:'scene:art',value:'https://evil.invalid/x.png'}],{objects:scene.objects,events:scene.timing.events,positionVersion:2}),/内容参数无效/);
 assert.throws(()=>applyRefineOperations(base,[{op:'text',id:'scene:title',value:'x'},{op:'text',id:'scene:title',value:'y'}],{objects:scene.objects,events:scene.timing.events,positionVersion:2}),/重复/);
});

test('studio marker and draft event reuse content contract without altering marker versions',()=>{
 assert.deepEqual(positionPreview({width:320,height:180,version:2}),{'data-remotion-agent-preview':'','data-remotion-agent-refine':JSON.stringify({version:2,width:320,height:180})});
 const events=new EventTarget();let draft;
 const off=subscribeToPositionDraft(value=>draft=value,events);
 assert.equal(draft,null);events.__remotionAgentRefinement={content:{title:{text:'draft'}}};events.dispatchEvent(new Event('remotion-agent:refine'));assert.equal(draft.content.title.text,'draft');off();
});
