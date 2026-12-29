import test from 'node:test';
import assert from 'node:assert/strict';
import {ChildProcess,execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {still,withDeliverySession,withStillBatch} from '../runtime/delivery.mjs';
import {observeSnapshot} from '../runtime/observations.mjs';
import {observe} from '../src/agent-observe.mjs';
import {liveProduction} from '../src/live-production.mjs';
import {loopbackAvailable} from './loopback.mjs';

const root=fileURLToPath(new URL('../starter/',import.meta.url));
const read=file=>JSON.parse(readFileSync(new URL('../starter/'+file,import.meta.url)));
const asset='artwork/night.svg';

// The red channel exposes the actual number of seeks. Green encodes the frame.
function counter(){
  const scene={id:'counter',width:32,height:24,fps:10,duration:25};
  const script=`
    let seeks=0;
    window.seekFrame=f=>{
      document.body.style.background='rgb('+(++seeks)+','+f+',0)';
      document.body.dataset.frame=f;
    };`;
  return {script,job:{scene,manifest:{compositions:[scene]},values:{}},assets:new Map()};
}
const samples=result=>result.content.slice(1).map(block=>
  [...PNG.sync.read(Buffer.from(block.data,'base64')).data.subarray(0,2)]);

test('静帧导出与观察都拒绝误停在其他帧的页面',async t=>{
  const sample=counter();
  sample.script=sample.script.replace('dataset.frame=f','dataset.frame=f+1');
  await assert.rejects(still(sample,7),/wrong frame 7/);
  await assert.rejects(observeSnapshot(sample,'video_frames',{frames:[7]},t.signal),/wrong frame 7/);
});

test('一批内置静帧只复用进程，隔离页面、替换脚本及已取消请求不进入复用池',async t=>{
  const {withProject}=await import('../runtime/test/corpus/suite.mjs');
  const {projects}=await import('../runtime/test/corpus/projects.mjs');
  const {prepare}=await import('../runtime/host.mjs');
  await withProject(projects[0],async({dir})=>{
    const input=await prepare({directory:dir});
    const original=PNG.sync.read(await still(input,0)).data;
    const entries=[];
    await withDeliverySession(async session=>{
      const release=session.release;
      session.release=entry=>{
        entries.push({browser:entry.browser,jobs:entry.jobs,contexts:entry.browser.browserContexts().length});
        return release(entry);
      };
      const capture=(snapshot,f=0,signal=t.signal)=>still(snapshot,f,{signal,session});
      assert.deepEqual(PNG.sync.read(await capture(input)).data,original);
      await capture({...input,job:{...input.job,isolated:true}});
      const custom=await capture({...input,script:counter().script},7);
      assert.deepEqual([...PNG.sync.read(custom).data.subarray(0,2)],[1,7]);
      await assert.rejects(capture(input,3,AbortSignal.abort()),{name:'AbortError'});
      await capture(input,4);
      assert.deepEqual(PNG.sync.read(await capture(input)).data,original);
      assert.deepEqual(entries.map(e=>[e.jobs,e.contexts]),[[1,1],[2,1],[3,1]]);
      assert.equal(new Set(entries.map(e=>e.browser)).size,1);
    });
    assert(!entries[0].browser.connected);
  });
});

test('成批取图按需启动，换工程和换脚本不串画面，取消后释放进程',async t=>{
  if(!await loopbackAvailable()){
    t.skip('当前环境禁止回环监听，无法验证多浏览器进程池');
    return;
  }
  const {withProject}=await import('../runtime/test/corpus/suite.mjs');
  const {projects}=await import('../runtime/test/corpus/projects.mjs');
  const {prepare}=await import('../runtime/host.mjs');
  const load=project=>withProject(project,({dir})=>prepare({directory:dir}));
  const a=await load(projects[0]),b=await load(projects[2]);
  const expected=await still(b,8);
  const spawn=t.mock.method(ChildProcess.prototype,'spawn');
  const browsers=()=>spawn.mock.calls.filter(call=>call.arguments[0].args?.includes('--remote-debugging-pipe'));
  await withStillBatch(()=>{});
  assert.equal(browsers().length,0);
  const controller=new AbortController();
  await assert.rejects(withStillBatch(async capture=>{
    const first=await capture(a,3);
    assert((await capture(b,8)).equals(expected));
    assert(!(first.equals(expected)));
    assert.equal(browsers().length,1);
    const custom={...a,script:counter().script};
    for(const frame of [6,10]){
      const image=PNG.sync.read(await capture(custom,frame));
      assert.deepEqual([...image.data.subarray(0,2)],[1,frame]);
    }
    assert((await capture(a,3)).equals(first));
    assert.equal(browsers().length,3);
    controller.abort();
    await capture(b,4);
  },controller.signal),{name:'AbortError'});
  assert.equal(browsers().length,3);
  for(const {this:child} of browsers())assert(child.exitCode!=null||child.signalCode!=null);
});

test('静帧、局部观察和透明图层保留原始像素，单次取图只执行一次工程脚本',async t=>{
  const sample=counter();
  const image=PNG.sync.read(await still(sample,15));
  assert.deepEqual([...image.data.subarray(0,4)],[1,15,0,255]);
  const crop={x:4,y:8,width:16,height:8};
  const result=await observeSnapshot(sample,'video_frames',{frames:[15],crop},t.signal);
  const part=PNG.sync.read(Buffer.from(result.content[1].data,'base64'));
  assert.deepEqual([part.width,part.height],[16,8]);
  const expected=new PNG({width:16,height:8});
  PNG.bitblt(image,expected,4,8,16,8,0,0);
  assert.deepEqual(part.data,expected.data);
  sample.job.mode='check';
  sample.script=`window.seekFrame=f=>{
    document.getElementById('stage').style.cssText='margin:8px;width:4px;height:4px;background:#eeaff2';
    document.body.dataset.frame=f;
  }`;
  const layer=PNG.sync.read(await still(sample,6));
  const inside=(9*32+9)*4;
  assert.equal(layer.data[3],0);
  assert.deepEqual([...layer.data.subarray(inside,inside+4)],[238,175,242,255]);
});

test('按当前页实际时刻取图，逆序、重复、同帧秒数和翻页结果均与请求一一对应',async t=>{
  const get=q=>observeSnapshot(counter(),'video_frames',q,t.signal);
  const times=[2.41,.31,2.48,.31,0];
  const page=await get({seconds:times});
  assert.deepEqual(samples(page),[[1,24],[2,3],[1,24],[2,3],[3,0]]);
  assert.deepEqual(page.details.frames.map(p=>p.frame),[24,3,24,3,0]);
  assert.equal(page.details.count,25);
  assert.equal(page.details.lastFrame,24);
  const frames=[...Array(8).fill(24),3,24,3];
  assert.equal((await get({frames})).details.returned,frames.length);
  const first=await get({frames,limit:8});
  assert.equal(first.details.next,8);
  assert.deepEqual(samples(first),Array(8).fill([1,24]));
  const second=await get({frames,offset:first.details.next});
  assert.equal(second.details.next,undefined);
  assert.equal(second.details.total,frames.length);
  assert.deepEqual(samples(second),[[1,3],[2,24],[1,3]]);
});

test('工程 CLI 与窗口工具均保留静图重复项，换图重新读取',async t=>{
  const bin=fileURLToPath(new URL('../bin.mjs',import.meta.url));
  const frames=[0,0,0];
  const cli=JSON.parse(execFileSync(process.execPath,[bin,'pick',JSON.stringify({source:asset,frames})],{cwd:root}));
  const manifest=read('vidbricks-project.json');
  const snap={manifest,values:read('vidbricks-refine.json'),composition:manifest.compositions[0].id,generation:1,production:true};
  const window={};
  const get=asset=>liveProduction(root,window,snap,{method:'video_frames',asset,frames},assert.fail,t.signal);
  const view=await get(asset);
  assert.deepEqual(view.content,cli.content);
  assert.equal(view.details.lastFrame,0);
  assert.equal(view.content.length,4);
  assert.equal(view.content[1].data,view.content[3].data);
  const changed=await get('artwork/sunrise.svg');
  assert.notEqual(changed.details.revision,view.details.revision);
  assert.notEqual(changed.content[1].data,view.content[1].data);
});

test('启动渲染器前拒绝越界、冲突或无权读取的请求，不裁掉越界项或伪造回执',async t=>{
  const previous=process.env.VIDBRICKS_SHELL;
  process.env.VIDBRICKS_SHELL='missing-renderer';
  t.after(()=>{
    if(previous===undefined)delete process.env.VIDBRICKS_SHELL;
    else process.env.VIDBRICKS_SHELL=previous;
  });
  const get=q=>observeSnapshot(counter(),'video_frames',q,t.signal);
  await assert.rejects(get({frames:[24,25,4,70,4]}),/末帧 24.*frames 越界 \[25,70\].*frames=\[24,4,4\]/);
  await assert.rejects(get({seconds:[.2,2.5,2.7]}),/seconds 越界 \[2\.5,2\.7\].*seconds=\[0\.2\]/);
  await assert.rejects(get({from:2,to:26}),/帧区间越界/);
  await assert.rejects(get({crop:{x:31,y:0,width:2,height:1}}),/裁剪区域超出/);
  await assert.rejects(observe(root,'video_pick',{source:asset,frames:[0,7]},t.signal),/末帧 0.*越界 \[7\]/);
  await assert.rejects(observe(root,'video_pick',{source:'unlisted.jpg',frames:[9]},t.signal),/授权/);
  await assert.rejects(observe(root,'video_frames',{asset,seconds:[0],frames:[0]},t.signal),/FRAME_SELECTOR_CONFLICT/);
});
