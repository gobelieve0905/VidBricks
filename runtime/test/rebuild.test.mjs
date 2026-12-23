import {test} from 'node:test';
import assert from 'node:assert/strict';
import {schema} from '../src/schema.mjs';
import {validateProject} from '../src/contract.mjs';
import {protection} from '../src/guard.mjs';
import {rebuild} from '../src/rebuild.mjs';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {root} from '../build.mjs';

const manifest=readProjectManifest(root),scene=manifest.compositions[0],id=scene.id;
const registry=schema(manifest),values=readRefinement(root).values;
const doc={manifest,values},title='scene:title';
const replace={anchor:title,replace:true,kind:'text',name:'口号',color:'#a74236',x:50,y:50,width:85,height:30,text:'新口号'};
const render=(doc,k)=>validateProject(registry,doc.manifest,doc.values).get(id).frame(k)
  .visuals.map(v=>[v.row.id,v.input.text,v.row.tr,v.row.time]);

test('替换跨界组件仅在区间内隐藏，报告无法继承的精修值',()=>{
  const manual={manifest,values:{...values,positions:{[title]:[30,18]},content:{[title]:{text:'手改标题'}}}};
  const result=rebuild(registry,manual,id,32,{kind:'range',from:22,to:40},{layers:[replace]});
  assert.match(result.losses.join(),/position/);
  assert.match(result.losses.join(),/text/);
  for(const k of [0,21,40,80])assert.deepEqual(render(result.next,k),render(manual,k));
  const graphic=render(result.next,29);
  assert(!graphic.some(([id])=>id===title));
  assert(graphic.some(([,text])=>text==='新口号'));
});
test('选中组件的重构不能覆盖受保护位置、关联素材或范围外的其他层',()=>{
  const run=(draft,item,options={kind:'selection',ids:[title]})=>rebuild(registry,draft,id,25,options,{layers:[item]});
  const edited={manifest,values:protection(scene,values,[title],['position'],true)};
  assert(run(edited,replace).conflicts.length);
  assert.deepEqual(run(doc,{...replace,anchor:'cards:a:disc'}).outside,['cards:a:disc']);
  const image=run(doc,{...replace,anchor:'scene:artwork'},{kind:'all'});
  assert(image.next);
  const protectedDoc=structuredClone(doc);
  protectedDoc.manifest.compositions[0].objects.find(row=>row.id==='scene:artwork').role='product';
  assert.match(run(protectedDoc,{...replace,anchor:'scene:artwork'},{kind:'all'}).conflicts.join(),/保留商品/);
  assert(run(doc,replace).next);
});
test('未验证的组件类型、颜色、排版和时间不产生新版本',()=>{
  for(const override of [{kind:'script'},{color:'red'},{fontSize:9999},{to:20,from:32},{x:-1}])
    assert.throws(()=>rebuild(registry,doc,id,30,{kind:'all'},{layers:[{...replace,...override}]}));
});
