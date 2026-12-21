import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './creation-case.mjs';
import {prepare} from '../host.mjs';
import {auditControls,auditDrawingChange,sameResponse} from '../control-audit.mjs';
import {checkDesktopProject} from '../../src/migration.mjs';
import {saveJson} from '../../src/files.mjs';

for(const renderer of ['tsx','canvas'])test(renderer+' 单独验证每个控件，拒绝被其他有效参数掩盖的空挂属性',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-control-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc:{manifest},id}=fixture(directory,false);
  manifest.art='src/art.tsx';
  const field={type:'number',range:[1,60],default:12,editable:true};
  manifest.components=[{name:'Gem',version:1,...(renderer==='canvas'?{renderer}:{}),
    props:{radius:{...field,label:'半径'},unused:{...field,label:'空挂'}},content:{}}];
  manifest.componentVersions.Gem=1;
  manifest.compositions[0].objects.push({id:'gem',name:'光点',component:'Gem',size:[128,128],scalable:true,
    pivot:[200,170],props:{radius:12,unused:12}});
  fs.mkdirSync(path.join(directory,'src'));
  fs.writeFileSync(path.join(directory,'src/art.tsx'),renderer==='tsx'?
    'export default {Gem:({props}:{props:{radius:number}})=><svg width="128" height="128"><circle cx="64" cy="64" r={props.radius} fill="red"/></svg>};':
    'export default {Gem:({layers}:{layers:{props:{radius:number}}[]})=>({draw(canvas:HTMLCanvasElement){const g=canvas.getContext("2d")!; for(const {props} of layers){g.fillStyle="red";g.fillRect(100,100,props.radius,50)}}})};');
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  saveJson(path.join(directory,'vidbricks-checks.json'),[{composition:id,id:'gem',op:'props',value:{radius:42,unused:38}}]);
  const {verified,pending}=checkDesktopProject(directory,{edits:true});
  assert.equal(verified,undefined);
  assert.equal(pending.length,1);
  const snapshot=await prepare({directory});
  const results=await auditControls(snapshot,{pending,strict:false});
  assert.deepEqual(results.map(r=>[r.key,r.status]),[['radius','verified'],['unused','unchanged']]);
  await assert.rejects(auditControls(snapshot),/gem.unused/);
  const move={id:'gem',composition:id,frame:12,op:'move',value:[20,0]};
  const moved=await auditControls(snapshot,{pending:[move],strict:false});
  assert.equal(moved.find(r=>r.op==='move').status,renderer==='tsx'?'verified':'unchanged');
});

test('导入属性面板按工程指定帧和值试改条件参数，停用空挂属性且不改原文件',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-panel-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc:{manifest}}=fixture(directory,false);
  const field={type:'number',range:[1,60],default:12,editable:true};
  manifest.art='src/art.tsx';
  manifest.components=[{name:'Dot',version:1,props:{radius:{...field,label:'半径'},unused:{...field,label:'无效'},
    trimBefore:{...field,label:'形变',range:[0,.5],default:0},asset:{...field,label:'密度'}},content:{}}];
  manifest.componentVersions.Dot=1;
  manifest.compositions[0].objects.push({id:'dot',component:'Dot',name:'圆',pivot:[160,160],size:[128,128],
    scalable:true,props:{radius:12,unused:23,trimBefore:0,asset:12}});
  fs.mkdirSync(path.join(directory,'src'));
  saveJson(path.join(directory,'vidbricks-checks.json'),[
    {composition:manifest.compositions[0].id,id:'dot',op:'props',frame:13,value:{radius:42,unused:31}}]);
  fs.writeFileSync(path.join(directory,'src/art.tsx'),'export default {Dot:({props,frame}:{props:{radius:number,trimBefore:number,asset:number},frame:number})=><svg width="128" height="128"><circle cx="64" cy="64" r={frame===13&&props.radius===42?42:12+props.trimBefore*10+props.asset/4} fill="red"/></svg>};');
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  const saved=()=>fs.readFileSync(path.join(directory,'vidbricks-refine.json'),'utf8');
  const before=saved();
  const {startEditor}=await import('../editor.mjs');
  const {withPage}=await import('../../scripts/render/browser.mjs');
  const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
  try{
    await withPage({script:'window.seekFrame=()=>{}',job:{scene:{width:1450,height:900}}},async({page})=>{
      await page.goto(editor.url);
      await page.waitForFunction(()=>window.vidbricks);
      await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="dot"] .name').click());
      await page.waitForFunction(()=>document.querySelector('#panel').shadowRoot.querySelector('[data-field=unused]')?.dataset.audit);
      const result=await page.evaluate(()=>['radius','unused','trimBefore','asset'].map(key=>{
        const control=document.querySelector('#panel').shadowRoot.querySelector('[data-field='+key+']');
        return [control.dataset.audit,control.disabled];
      }));
      assert.deepEqual(result,[['verified',false],['unchanged',true],['verified',false],['verified',false]]);
      await page.evaluate(()=>{
        const input=document.querySelector('#panel').shadowRoot.querySelector('[data-field=asset]');
        input.value='18';input.dispatchEvent(new Event('change'));
      });
      await page.waitForFunction(()=>window.vidbricks.sequences().find(n=>n.id==='dot').props.asset===18);
      await page.evaluate(()=>{
        const input=document.querySelector('#panel').shadowRoot.querySelector('[aria-label=X]');
        input.value='0.25';input.dispatchEvent(new Event('change'));
      });
      await page.waitForFunction(()=>document.querySelector('#panel').shadowRoot.querySelector('[aria-label=X]')?.valueAsNumber===.25);
      await page.waitForFunction(()=>document.querySelector('#art [data-layer=dot]')?.style.left==='96.25px');
    });
  }finally{await editor.close();}
  assert.equal(saved(),before);
});

test('音频参数逐项核对实际采样，静音时不会把数据变化判为有效',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-audio-control-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const body=fixture(directory,false);
  const {compileScene}=await import('../agent-scene.mjs');
  const {replaceScene}=await import('../src/story.mjs');
  for(const volume of [100,0]){
    const {scene}=compileScene({objects:[{kind:'ellipse',id:'dot'},{kind:'audio',id:'fx',path:'hit.wav',volume}]},
      {...body,brief:'标题音效',files:body.media});
    const doc=replaceScene(body.doc,body.id,scene);
    saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
    const snapshot=await prepare({directory});
    const controls=await auditControls(snapshot,{target:'fx',strict:false});
    for(const key of ['loop','trimBefore'])assert.equal(controls.find(c=>c.key===key).status,volume?'verified':'unchanged');
    assert.equal(controls.find(c=>c.key==='asset').status,'untested');
  }
});

function modeFixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-modes-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc,id}=fixture(directory,false);
  const {manifest}=doc;
  manifest.art='src/art.tsx';
  const number={type:'number',range:[1,60],default:12,editable:true};
  const props=Object.fromEntries(['probe','screen','movie','real','pulse'].map(key=>[key,{...number,label:key}]));
  manifest.components=[{name:'Dot',version:1,props,content:{}}];
  manifest.componentVersions.Dot=1;
  manifest.compositions[0].objects.push({id:'dot',component:'Dot',name:'圆',pivot:[160,160],size:[128,128],
    scalable:true,props:Object.fromEntries(Object.keys(props).map(key=>[key,12]))});
  fs.mkdirSync(path.join(directory,'src'));
  fs.writeFileSync(path.join(directory,'src/art.tsx'),
    'export default {Dot:({mode,props,frame}:{mode:string,props:Record<string,number>,frame:number})=><svg width="128" height="128"><circle cx="64" cy="64" r={props.real+(mode==="check"?props.probe:mode==="preview"?props.screen:props.movie)+(frame===13?props.pulse:0)} fill="red"/></svg>};');
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  return {directory,id,doc};
}

test('检查模式、预览或导出中单独有效的参数都不得通过',async t=>{
  const {directory,id}=modeFixture(t);
  const snapshot=await prepare({directory});
  const pending=[{composition:id,id:'dot',op:'props',frame:13,value:{probe:21,screen:22,movie:23,real:24,pulse:25}}];
  const rows=await auditControls(snapshot,{pending,strict:false});
  assert.deepEqual(rows.filter(r=>r.status==='verified').map(r=>r.key),['real','pulse']);
  await assert.rejects(auditControls(snapshot,{pending}),/dot.probe.*dot.screen.*dot.movie/);
});

test('合并后重新执行指定帧和值，保留条件参数并拒绝已经不生效的测试值',async t=>{
  const {directory,id,doc}=modeFixture(t);
  const {reviewMerged}=await import('../agent-review.mjs');
  const layer=doc.manifest.compositions[0].objects.at(-1);
  layer.props={pulse:12};
  fs.writeFileSync(path.join(directory,'src/art.tsx'),
    'export default {Dot:({props,frame}:{props:{pulse:number},frame:number})=><svg width="128" height="128"><circle cx="64" cy="64" r={frame===13&&props.pulse===42?28:12} fill="red"/></svg>};');
  const run=pulse=>reviewMerged(directory,doc,id,AbortSignal.timeout(30000),undefined,undefined,
    [{id:'dot',op:'props',frame:13,value:{pulse}}]);
  await run(42);
  await assert.rejects(run(23),/dot.pulse/);
});

test('只改源码注释不能冒充改色，目标实例真实改色能通过',async t=>{
  const {directory}=modeFixture(t);
  const file=path.join(directory,'src/art.tsx');
  const source=fs.readFileSync(file,'utf8');
  const snapshot=()=>prepare({directory});
  const before=await snapshot();
  fs.writeFileSync(file,source+'\n// change to blue');
  await assert.rejects(auditDrawingChange(before,await snapshot(),'dot',[]),/同步变化/);
  fs.writeFileSync(file,source.replace('fill="red"','fill="blue"'));
  await auditDrawingChange(before,await snapshot(),'dot',[]);
});

test('Canvas 独显时读取属性、合批后忽略属性，不能用遮挡绕过验收',async t=>{
  const {directory,doc}=modeFixture(t);
  const {manifest}=doc,rows=manifest.compositions[0].objects;
  manifest.components[0].renderer='canvas';
  const dot=rows.at(-1);
  dot.props={real:12};
  rows.push({...dot,id:'other',pivot:[370,160],props:{}});
  fs.writeFileSync(path.join(directory,'src/art.tsx'),
    'export default {Dot:({layers}:{layers:{row:{id:string},props:{real:number}}[]})=>({draw(canvas:HTMLCanvasElement){const ctx=canvas.getContext("2d")!; for(const item of layers){ctx.fillStyle="red"; ctx.fillRect(item.row.id==="dot"?120:350,130,layers.length===1?item.props.real:12,50)}}})};');
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  const snapshot=await prepare({directory});
  await assert.rejects(auditControls(snapshot),/dot.real .*ignored/);
  rows.push({id:'curtain',name:'前景',component:'Shape',size:[640,360],pivot:[320,180],scalable:true,props:{tint:'#123456',radius:0}});
  manifest.componentVersions.Shape=1;
  saveJson(path.join(directory,'vidbricks-project.json'),manifest);
  const results=await auditControls(await prepare({directory}));
  assert.equal(results[0].status,'isolated');
});

test('预览和导出都变化但方向相反时，不能把该参数验收为有效',async t=>{
  const {directory,id,doc}=modeFixture(t);
  doc.manifest.compositions[0].objects.at(-1).props={real:12};
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  const file=path.join(directory,'src/art.tsx');
  fs.writeFileSync(file,'export default {Dot:({mode,props}:{mode:string,props:{real:number}})=><div style={{width:mode==="preview"?72-props.real:48+props.real,height:60,background:"red"}}/>};');
  const snapshot=await prepare({directory});
  const pending=[{composition:id,id:'dot',op:'props',frame:13,value:{real:24}}];
  await assert.rejects(auditControls(snapshot,{pending}),/dot.real .*mismatch/);
});

test('同一任务只复用完全相同的已通过控件验证，源码和条件帧变化必须重新检查',async t=>{
  const {directory,id,doc}=modeFixture(t);
  const layer=doc.manifest.compositions[0].objects.at(-1);
  layer.props={pulse:12};
  doc.manifest.components[0].props={pulse:doc.manifest.components[0].props.pulse};
  saveJson(path.join(directory,'vidbricks-project.json'),doc.manifest);
  const source=path.join(directory,'src/art.tsx');
  fs.writeFileSync(source,'export default {Dot:({props,frame}:{props:{pulse:number},frame:number})=><svg width="128" height="128"><circle cx="64" cy="64" r={frame===13?props.pulse:12} fill="red"/></svg>};');
  const memo={},snapshot=await prepare({directory});
  const pending=[{composition:id,id:'dot',op:'props',frame:13,value:{pulse:42}}];
  const first=await auditControls(snapshot,{pending,memo});
  assert.equal(first[0].status,'verified');
  assert.equal(await auditControls(snapshot,{pending,memo}),first);
  await assert.rejects(auditControls(snapshot,{pending:[{...pending[0],frame:14}],memo}),/dot.pulse/);
  fs.writeFileSync(source,fs.readFileSync(source,'utf8').replace('props.pulse:12','12:12'));
  await assert.rejects(auditControls(await prepare({directory}),{pending,memo}),/dot.pulse/);
});

test('第 463 帧内光试改保留真实响应，四个像素的稀疏色阶漂移不能冒充修改或阻止验证',()=>{
  const before=Buffer.alloc(1080*1920*4,128),after=Buffer.from(before);
  for(let i=0;i<12230;i++)after[4*i]=224;
  const a={before,after},noisy=Buffer.from(after);
  for(const x of [288,289])for(const y of [464,465])noisy[4*(1080*y+x)]++;
  const b={before,after:noisy};
  for(const cross of [false,true]){
    assert(sameResponse(a,b,cross));
    assert(!sameResponse({before:after,after},{before:after,after:noisy},cross));
    assert(!sameResponse(a,{before:after,after:before},cross));
    const flicker=Buffer.from(noisy);
    flicker[4*50000]+=4;
    assert(!sameResponse(a,{before,after:flicker},cross));
    flicker[4*50000]-=4;flicker[4*50000+3]++;
    assert(!sameResponse(a,{before,after:flicker},cross));
    for(let i=0;i<64;i++)noisy[4*(50000+i)]++;
    assert(!sameResponse(a,b,cross));
    for(let i=0;i<64;i++)noisy[4*(50000+i)]--;
  }
});
