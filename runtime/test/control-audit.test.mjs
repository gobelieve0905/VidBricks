import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fixture} from './creation-case.mjs';
import {prepare} from '../host.mjs';
import {auditControls} from '../control-audit.mjs';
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

test('导入工程属性面板会标出并停用空挂属性，不改原文件',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-panel-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const {doc:{manifest}}=fixture(directory,false);
  const field={type:'number',range:[1,60],default:12,editable:true};
  manifest.art='src/art.tsx';
  manifest.components=[{name:'Dot',version:1,props:{radius:{...field,label:'半径'},unused:{...field,label:'无效'}},content:{}}];
  manifest.componentVersions.Dot=1;
  manifest.compositions[0].objects.push({id:'dot',component:'Dot',name:'圆',pivot:[160,160],size:[128,128],
    scalable:true,props:{radius:12,unused:23}});
  fs.mkdirSync(path.join(directory,'src'));
  fs.writeFileSync(path.join(directory,'src/art.tsx'),'export default {Dot:({props}:{props:{radius:number}})=><svg width="128" height="128"><circle cx="64" cy="64" r={props.radius} fill="red"/></svg>};');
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
      const result=await page.evaluate(()=>['radius','unused'].map(key=>{
        const control=document.querySelector('#panel').shadowRoot.querySelector('[data-field='+key+']');
        return [control.dataset.audit,control.disabled];
      }));
      assert.deepEqual(result,[['verified',false],['unchanged',true]]);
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
