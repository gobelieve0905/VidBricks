import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {compileScene} from '../agent-scene.mjs';
import {checkDrawingBindings,mediaAudit,traceDrawingMedia} from '../agent-bindings.mjs';
import {review} from '../agent-review.mjs';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {contentValue,validateContentOverrides} from '../../src/content.mjs';

const file='artwork/night.svg',other='artwork/sunrise.svg';
const config={id:'LayeredScene',settings:{width:640,height:360,fps:30,seconds:3,count:1},brief:'展示商品',
  files:[file,other,'图库/样品_2.png'].map(path=>({kind:'image',name:path,path}))};
const content={asset:{kind:'image',default:file,options:[{name:'夜',path:file}]}};
const component={name:'Card',content:{asset:{type:'image',label:'图片',editable:true}}};
const card={id:'card',component:'Card',content,size:[180,120]};
const program={components:[component],objects:[card],editableSets:[]};
const {scene}=compileScene(program,config);

test('复合主体独立替换一个子层，其他实例和同组其他子层保持原件',()=>{
  const {scene}=compileScene({parts:{Panel:[
    {id:'frame',kind:'image',path:file},{id:'item',kind:'image',paths:[file,other]}
  ]},objects:[{id:'unit-{i}',part:'Panel',repeat:3}]},config);
  const nodes=new Map(scene.objects.map(n=>[n.id,n]));
  const changes=validateContentOverrides({'unit-0:item':{asset:other}},nodes);
  const read=id=>contentValue({content:changes},nodes.get(id),'asset');
  assert.deepEqual(['unit-0:item','unit-0:frame','unit-1:item','unit-2:item'].map(read),[other,file,other,file]);
});

test('无视觉模型、未调用 video_check 也会退回合层方案，重试成功后不带入旧组件',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-bindings-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),directory,{recursive:true});
  const read=key=>JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-'+key+'.json'),'utf8'));
  const doc={manifest:read('project'),values:read('refine')};
  let attempt=0;
  const result=await studioAgent({directory,state:{registry:new Map()},signal:AbortSignal.timeout(20000),
    invoke:async({cwd,prompt,onWrite})=>{
      attempt++;
      if(attempt===1){
        fs.mkdirSync(path.join(cwd,'drawings'));
        fs.writeFileSync(path.join(cwd,'drawings/art.tsx'),"export default {Card:()=> <img src='/assets/artwork/night.svg'/>}");
        fs.writeFileSync(path.join(cwd,'scene.json'),JSON.stringify(program));
        onWrite();
        return '';
      }
      assert.match(prompt,/内嵌了素材路径 artwork\/night.svg/);
      return JSON.stringify({components:[],objects:[{id:'photo-{i}',kind:'image',path:file,repeat:2,pivot:['160+320*i',180]}]});
    }},{doc,id:config.id,prompt:config.brief,settings:config.settings,files:[file],autoSound:false},config.files.slice(0,1),{});
  assert.equal(attempt,2);
  assert.deepEqual(result.drawings,{});
  assert.deepEqual(result.scene.objects.map(n=>[n.id,n.component,n.content.asset.default]),
    [['photo-0','Artwork',file],['photo-1','Artwork',file]]);
});

test('素材路径不能暗藏在辅助函数、子模块、属性或不可替换的槽内',()=>{
  const check=(source,definition=component)=>checkDrawingBindings(scene,[definition],{'drawings/helper.ts':source},config.files);
  for(const source of [
    "export const item = '/assets/artwork/night.svg'",
    "export const item = 'url(/assets/"+encodeURI('图库/样品_2.png')+")'",
    'export const item = (i:number)=>`/assets/图库/样品_${i}.png`'
  ])assert.throws(()=>check(source),/drawings\/helper.ts:1.*内嵌.*parts/);
  assert.equal(check("// artwork/night.svg\nexport const item = (assetUrl:string)=>assetUrl").length,1);
  assert.throws(()=>check('',{...component,props:{src:{default:file}}}),/props.src/);
  assert.throws(()=>check('',{...component,content:{asset:{editable:false}}}),/未开放替换/);
  assert.throws(()=>compileScene({objects:[{...card,path:file}]},config),/原生素材层/);
  assert.throws(()=>compileScene({objects:[{...card,content:{asset:{...content.asset,default:other}}}]},config),/未选中/);
});

test('实际验收允许同一绑定重复绘制和装饰循环，拒绝空挂素材',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-binding-'));
  try{
    fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),root,{recursive:true});
    fs.mkdirSync(path.join(root,'drawings'));
    function inspect(body,objects=program.objects){
      fs.writeFileSync(path.join(root,'drawings/art.tsx'),
        'export default {Card:({assetUrl}:{assetUrl:string})=><svg width="180" height="120">'+body+'</svg>}');
      return review(root,config,{...program,objects});
    }
    const photo='<image width="80" height="90" href={assetUrl}/>';
    const tiled=await inspect(photo+photo);
    assert.deepEqual(tiled.report.assets,[file]);
    assert.equal(tiled.report.customLayers,1);
    const stars='{[10,20,30,40].map(x=><circle key={x} cx={x} cy="10" r="2"/>)}';
    await assert.rejects(inspect(stars),/card.*未绘制对应原件/);
    const {report}=await inspect(photo+stars,[{...card,id:'item-{i}',repeat:3,pivot:['120+180*i',180]}]);
    assert.equal(report.customLayers,3);
    assert.deepEqual(report.assets,[file]);
  }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('复用已有组件也检查 DOM、CSS 和 Canvas 实际绘制，合批时逐件对账',async()=>{
  await withPage({job:{scene:{width:640,height:360}},assets:new Map(),
    script:'window.seekFrame=()=>{}'},async({page})=>{
    await page.evaluate(traceDrawingMedia);
    const unbound=compileScene({objects:[{...card,content:undefined}]},config).scene;
    const audit=mediaAudit(unbound,unbound.objects,[component]);
    for(const html of ['<img src="/assets/artwork/night.svg">','<div style="background:url(/assets/artwork/night.svg)"></div>',
      '<svg><defs><image id="src" href="/assets/artwork/night.svg"/></defs><use href="#src"/></svg>']){
      await page.evaluate(html=>{document.querySelector('#stage').innerHTML='<div><div data-layer="card">'+html+'</div></div>'},html);
      await assert.rejects(audit.inspect(page,0),/card.*night.svg.*独立绑定/);
    }
    await page.evaluate(()=>{
      const items=[10,50,90].map(x=>'<g transform="translate('+x+',50)"><circle r="12"/><text>A</text></g>');
      document.querySelector('[data-layer]').innerHTML='<svg>'+items.join('')+'</svg>';
    });
    await audit.inspect(page,0);
    assert.deepEqual(audit.finish(),[{id:'card',frame:0,layers:1,marks:3}]);
    const layers=compileScene({objects:[card,{...card,id:'second'}]},config).scene;
    const batch=mediaAudit(layers,layers.objects,[{...component,renderer:'canvas'}]);
    await page.evaluate(()=>{
      document.querySelector('#stage').innerHTML='<div><canvas data-layer="card"></canvas></div>';
      const ctx=document.querySelector('canvas').getContext('2d');
      const source=document.createElement('canvas');
      source.src='/assets/artwork/night.svg';
      window.paint=n=>{ctx.reset();for(let i=0;i<n;i++)ctx.drawImage(source,i*5,0)};
      window.paint(2);
    });
    await batch.inspect(page,0);
    batch.finish();
    await page.evaluate(()=>window.paint(3));
    await batch.inspect(page,1); // A bound texture can be drawn more than once.
    batch.finish();
    await page.evaluate(()=>{
      window.paint(2);
      for(let i=0;i<6;i++)document.querySelector('canvas').getContext('2d').fillText('A',i*10,10);
    });
    await batch.inspect(page,2);
    assert.deepEqual(batch.finish(),[{id:'card',frame:2,layers:2,marks:6}]);
    await page.evaluate(()=>{
      const ctx=document.querySelector('canvas').getContext('2d');
      for(let i=0;i<6;i++)ctx.arc(i*10,10,5,0,2*Math.PI);
    });
    await batch.inspect(page,3);
    assert.equal(batch.finish()[0].marks,6);
  });
});

test('声明独立的 Canvas 实例必须跟随单体位移，固定整批绘制返回对象和帧',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-binding-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),root,{recursive:true});
  fs.mkdirSync(path.join(root,'drawings'));
  const objects=[{id:'bead-{i}',component:'Bead',repeat:2,pivot:['120+180*i',180],size:[60,60]}];
  const inspect=source=>{
    fs.writeFileSync(path.join(root,'drawings/art.tsx'),
      'export default {Bead:({layers}:{layers:{row:{tr:{pivot:number[]}}}[]})=>({draw(canvas:HTMLCanvasElement){const ctx=canvas.getContext("2d")!;'+source+'}})}');
    return review(root,config,{objects,components:[{name:'Bead',renderer:'canvas'}]});
  };
  await assert.rejects(inspect('ctx.fillRect(120,180,40,40);ctx.fillRect(300,180,40,40)'),error=>{
    assert.equal(error.issue?.object,'bead-0',error.message);
    assert.equal(error.issue.frame,45);
    assert.match(error.issue.reason,/移动/);
    return true;
  });
  assert.equal((await inspect('for(const {row} of layers)ctx.fillRect(row.tr.pivot[0],180,40,40)')).report.subjects,2);
});
