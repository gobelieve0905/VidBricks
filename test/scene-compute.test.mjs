import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture,settings} from '../runtime/test/creation-case.mjs';
import {compileScene} from '../runtime/agent-scene.mjs';
import {completeSound} from '../runtime/video-sound.mjs';
import {arrange} from '../runtime/agent-sound.mjs';
import {computeTool} from '../src/scene-compute.mjs';
import {appendTool} from '../src/scene-append.mjs';
import {patchTool} from '../src/scene-patch.mjs';
import {liveProduction} from '../src/live-production.mjs';

function draft(objects=[]){
  let raw=JSON.stringify({objects}),writes=0;
  const writer={settings,read:()=>raw,execute:(_,data)=>{
    assert.equal(data.path,'scene.json');
    raw=data.content;writes++;
  }};
  const tool=computeTool('.',writer,appendTool('.',writer),patchTool('.',writer));
  const call=(mode,expression,revision,signal)=>tool.execute('batch',{mode,expression,revision},signal);
  const inspect=async expression=>JSON.parse((await call('inspect',expression)).content[0].text);
  return {call,inspect,read:()=>JSON.parse(raw),writes:()=>writes};
}

test('同一个多行脚本在 Studio 工作稿和外置窗口生成一致的多层场景，局部修订仍需最新版本',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vb-compute-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {id,doc}=fixture(root,false);
  const snap={composition:id,manifest:doc.manifest,values:doc.values,base:1,generation:1,production:true};
  const w={},invoke=(method,args)=>liveProduction(root,w,snap,{method,...args},assert.fail);
  await invoke('video_begin',{prompt:'制作可编辑的图层',settings,autoSound:true});
  const studio=draft();
  const expression=`
    const objects=[];
    function draw(x,y,size=[30,20]){
      const obj={kind:"rectangle",size,pivot:[x,y]};
      obj.id="tile-"+String(objects.length).padStart(2,"0");
      return obj;
    }
    for(let y=40;y<settings.height;y+=80){
      for(let x=40;x<settings.width;x+=80){
        if(y===120 && x===40)continue;
        objects.push(draw(x,y));
      }
    }
    return {objects};
  `;
  await studio.call('replace',expression);
  await invoke('video_compute',{mode:'replace',expression});
  const check=()=>{
    const soundConfig={id,settings,files:[],brief:'制作可编辑的图层'};
    const completed=completeSound(studio.read(),soundConfig);
    const arranged=arrange(completed,soundConfig);
    const expected=compileScene(arranged.program,arranged.config).scene;
    assert.deepEqual(JSON.parse(JSON.stringify(w.stage.manifest.compositions[0])),JSON.parse(JSON.stringify(expected)));
  };
  check();
  assert.equal(studio.read().objects.length,31);
  const {details:{revision}}=await studio.call('inspect','scene.objects.length');
  const patch=`
    const patches=[];
    for(const {id,pivot:[x,y]} of scene.objects){
      if(x>120)break;
      patches.push({id,changes:{pivot:[x+3,y+5]}});
    }
    return {patches};
  `;
  await studio.call('patch',patch,revision);
  await invoke('video_compute',{mode:'patch',expression:patch});
  check();
  assert.deepEqual(studio.read().objects.slice(0,3).map(o=>o.pivot),[[43,45],[123,45],[200,40]]);
  await assert.rejects(studio.call('patch',patch,revision),/工作稿已变化/);
  assert.equal(studio.writes(),2);
});

test('局部闭包、循环作用域、函数回调、嵌套赋值、对象统计和数组操作',async()=>{
  const {call,inspect,read}=draft();
  await call('append',`
    const make=prefix=>(n,i)=>({id:prefix+i,kind:"ellipse",size:[n,n]});
    let n=0;
    const sizes=[];
    while(n<3){sizes.push(10+ ++n);}
    return sizes.map(make("dot-"));
  `);
  assert.deepEqual(read().objects.map(o=>o.size),[[11,11],[12,12],[13,13]]);
  const data=await inspect(`
    const objects=scene.objects.map(o=>({...o,size:[...o.size]}));
    const totals={},fns=[];
    let count=0;
    objects.forEach(function(row,i){
      const {kind}=row;
      totals[kind]??=0;
      totals[kind]+=row.size[0];
      row.size[1]*=2;
      count++;
    });
    for(let i=0;i<count;i++)fns.push(()=>i);
    {let count=100; count--;}
    const ids=objects.map(id);
    function id({id}){return id;}
    const popped=ids.pop();
    ids[ids.length]="last";
    return [totals,count,ids,popped,objects[1].size,scene.objects[1].size,fns.map(f=>f())];
  `);
  assert.deepEqual(data,[{ellipse:36},3,['dot-0','dot-1','last'],'dot-2',[12,24],[12,12],[0,1,2]]);
  assert.deepEqual(await inspect(`(()=>{
    function add(a,b){return a+b;}
    const twice=x=>[x,x];const compare=(a,b)=>b-a;
    const xs=Array.from({length:3},(_,i)=>i+1);
    return [xs.flatMap(twice).sort(compare), xs.reduce(add,0), xs];
  })()`),[[3,3,2,2,1,1],6,[1,2,3]]);
  assert.deepEqual(await inspect('{x:42,y:scene.missing??0}'),{x:42,y:0});
  assert.deepEqual(await inspect('Object.fromEntries(Object.entries({a:2,b:3}).map(([k,v])=>[k,v*2]));'),{a:4,b:6});
});

test('脚本不能修改输入或跨调用保留变量，禁止系统接口、动态执行和原型访问',async()=>{
  const {call,read,writes}=draft([{id:'keep',size:[12,14]}]);
  const original=read();
  for(const [code,reason] of [
    ['const copy=[...scene.objects];copy[0].size[0]++;',/只读/],
    ['function drop(a){a.pop();}drop(scene.objects);',/只读/],
    ['const s=settings;s.width=1;',/只读/],
    ['const n=1;n++;',/局部 let/],
    ['let a=[];a[123456789]=0;',/下标/],
    ['const obj={};obj["__"+"proto__"]={};',/禁止/],
    ['Object.fromEntries([["constructor","bad"]]);',/禁止/],
    ['function f(){} f["constr"+"uctor"];',/禁止/],
    ['const a={};a.prototype.x=1;',/禁止/],
    ['function f(){return process.env;}f();',/未知变量/],
    ['fetch("data:,");',/不支持/],
    ['import("node:fs");',/不支持/],
    ['eval("42");',/不支持/],
    ['new Function("return 42");',/不支持/],
    ['const fn=async ()=>1;',/同步/],
    ['const fn=()=>1;return {objects:[fn]};',/不能作为结果/],
    ['const marker=2;return missing;',/未知变量/],
    ['return marker;',/未知变量/]
  ])await assert.rejects(call('replace',code+' return {objects:[]};'),reason);
  assert.equal(writes(),0);
  assert.deepEqual(read(),original);
});

test('循环、递归、数组展开和输出均有上限，脚本中止或无返回时不会提交部分结果',async()=>{
  const {call,writes,inspect}=draft();
  for(const [expression,reason] of [
    ['const x=[];while(true){} return x;',/步骤预算|超时/],
    ['function again(){return again();}return again();',/层级/],
    ['const xs=map(1000,i=>i);return xs.flatMap(()=>xs);',/生成长度/],
    ['const a=[];a.push(a);return a;',/circular/i],
    ['const x="x".padStart(100000); return map(250,()=>x);',/场景容量/],
    ['const objects=[]; objects.push({id:"x"});',/return/],
    ['const x=1;return [x/0];',/有限/]
  ])await assert.rejects(call('append',expression),reason);
  const stop=new AbortController();
  const pending=call('append','while(true){}',undefined,stop.signal);
  stop.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(writes(),0);
  assert.equal(await inspect('let sum=0; for(let i=0;i<1000;i++)sum+=i; return sum;'),499500);
});
