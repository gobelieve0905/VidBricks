import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addFrame,mixAudio,videoInterval} from '../audio.mjs';
import {editLayers,layerFrame,layerGraph} from '../../src/layers.mjs';
import {prepare} from '../host.mjs';
import {audioScene} from './fixtures.mjs';

const {registry}=await prepare();
const base={positions:{},landings:{}};
const asset=(kind,file)=>({asset:{kind,default:file,options:[{name:file,path:file}]}});
const clip={id:'clip',component:'Video',name:'clip',pivot:[0,0],from:0,to:6,
  props:{trimBefore:0,volume:50},content:asset('video','a.webm')};
const music={id:'music',component:'Music',name:'music',pivot:[0,0],from:0,to:12,audio:true,
  props:{loop:true,trimBefore:1},content:asset('audio','b.wav')};
const scene={...audioScene,duration:12,objects:[clip,music]};
function snapshot(scene,values=base) {
  const assets=new Map(scene.objects.filter(n=>n.content).map(n=>['/assets/'+n.content.asset.default,['',n.id]]));
  return {job:{scene,manifest:{compositions:[scene]},values},registry,assets};
}
const ramp=frames=>Float32Array.from({length:frames*3200},(_,i)=>(1+Math.floor(i/3200))*(i%2?-1:1)/32768);
const first=pcm=>Array.from({length:pcm.length/3200},(_,i)=>pcm[i*3200]);

test('source trim, independent loop, gain and solo are applied before summing stereo',async()=>{
  const calls=[];
  const decoder=async id=>{calls.push(id);return ramp(id==='music'?4:10);};
  const snap=snapshot(scene,editLayers(scene,base,{clip:{timeMode:'stretch',out:12},music:{opacity:50}}));
  const pcm=await mixAudio(snap,{decoder});
  assert.deepEqual(calls,['music','clip']);
  assert.deepEqual(first(pcm),[1.5,2,3,1.5,2.5,3,4,2.5,3.5,4,5,3.5]);
  assert.equal(pcm[1],-pcm[0]);
  assert.deepEqual(first(await mixAudio(snap,{decoder,solo:['music']})),[1,1.5,2,.5,1,1.5,2,.5,1,1.5,2,.5]);
  assert.deepEqual(first(await mixAudio(snap,{decoder:async()=>null,solo:['clip']})),Array(12).fill(0));
  await assert.rejects(mixAudio(snap,{decoder:async()=>null}),/Sound.*music.*b.wav.*缺少音轨/);
});

test('continuous retiming follows the discrete video frame for all modes, holds have no audio tail',async()=>{
  for(const timeMode of ['stretch','loop','adaptive','hold','custom','source']) {
    const values=editLayers(scene,base,{clip:{timeMode,out:12}});
    const graph=layerGraph(scene,values);
    for(let at=0;at<12;at++) {
      const row=layerFrame(graph,values,at).nodes.get('clip');
      const [fraction,speed]=videoInterval(row,at);
      assert.equal(row.time+fraction,timeMode==='stretch'?at/2:timeMode==='loop'?at%6:
        ['hold','adaptive'].includes(timeMode)?Math.min(at,5):at);
      assert.equal(speed,timeMode==='stretch'?.5:['hold','adaptive'].includes(timeMode)&&at>=6?0:1);
    }
  }
  const snap=snapshot(scene,editLayers(scene,base,{clip:{timeMode:'source',in:2,out:5,props:{trimBefore:1}}}));
  assert.deepEqual(first(await mixAudio(snap,{decoder:async()=>ramp(6),solo:['clip']})),[0,0,2,2.5,3,0,0,0,0,0,0,0]);
});

test('anchored sounds retain the trimmed head and repeat only inside the owner',async()=>{
  const values=editLayers(audioScene,base,{challenge:{out:120,timeMode:'loop'},fx:{in:53,opacity:50}});
  const pcm=await mixAudio(snapshot(audioScene,values),{decoder:async()=>ramp(6)});
  const events=first(pcm).flatMap((x,i)=>x?[[i,x]]:[]);
  assert.deepEqual(events,[[53,1.5],[54,2],[55,2.5],[56,3],[115,1.5],[116,2],[117,2.5],[118,3]]);
});

test('non-divisible frame rates produce contiguous samples and fractional speed interpolates',()=>{
  const src=Float32Array.from({length:96000},(_,i)=>Math.floor(i/2)/65536);
  const out=new Float32Array(96000);
  for(let f=0;f<29;f++)addFrame(out,src,f,29,{position:f/2,speed:.5,gain:1});
  for(let i=0;i<48000;i++)assert(Math.abs(out[i*2]-i/4)<.001);
});

test('a one-shot bed ends in silence, while a layer keyframe changes gain',async()=>{
  const key=(f,opacity)=>({f,x:0,y:0,scale:100,opacity,ease:'linear'});
  const values=editLayers(scene,base,{music:{props:{loop:false,trimBefore:0},keys:[key(0,100),key(4,0)]}});
  const pcm=await mixAudio(snapshot(scene,values),{solo:['music'],decoder:async()=>ramp(3)});
  assert.deepEqual(first(pcm),[1,1.5,1.5,0,0,0,0,0,0,0,0,0]);
});

test('old videos keep absolute source frames, explicit offsets count from clip start',async()=>{
  const old={...clip,from:2,props:{volume:100}};
  const next={...old,props:{...old.props,trimBefore:0}};
  for (const [object,expected] of [[old,3],[next,1]]) {
    const pcm=await mixAudio(snapshot({...scene,objects:[object]}),{decoder:async()=>ramp(6)});
    assert.equal(first(pcm)[2],expected);
  }
});

test('按对象切分配乐跨镜头连续播放，独显和静音只影响本镜的音频',async()=>{
  const {createDocument,storyboard}=await import('../src/story.mjs');
  const settings={width:320,height:180,seconds:2,count:2,fps:30};
  const files=[{kind:'audio',name:'乐曲',path:'bed.wav'}];
  const shots=storyboard([1,2].map(i=>({title:String(i),seconds:1,background:'#eeeeee',ink:'#111111',accent:'#ff0000',sound:'none'})),settings,files);
  const doc=createDocument({manifest:{runtimeVersion:1,entry:'src/index.tsx',compositions:[{...scene,layerEntry:'src/Stage.tsx'}]},values:base},
    scene.id,{settings,files,shots,parts:[{},{}],prefix:'ad'});
  const generated=doc.manifest.compositions[0];
  const render=async(patch={},solo=[])=>{
    const values=editLayers(generated,doc.values,patch);
    const job={scene:{id:scene.id,fps:30,duration:60},manifest:doc.manifest,values};
    return first(await mixAudio({job,registry,assets:new Map([['/assets/bed.wav',['audio/wav','bed']]])},
      {solo,decoder:async()=>ramp(19)}));
  };
  const expected=Array.from({length:60},(_,i)=>1+i%19);
  assert.deepEqual(await render(),expected);
  assert.deepEqual(await render({},['ad:s2:product']),expected.map((v,i)=>i<30?0:v));
  assert.deepEqual(await render({'ad:s1:group:product':{opacity:0}}),expected.map((v,i)=>i<30?0:v));
  assert.deepEqual(await render({'ad:s2:product':{shift:3}}),[...expected.slice(0,30),0,0,0,...expected.slice(30,57)]);
});

test('未应用的 AI 绘制预览保留配乐与绑定音效的实际混音',async t=>{
  const {approvedRegistry,rememberArt,retainArt}=await import('../generated-art.mjs');
  const root='preview-audio-test';
  t.after(retainArt(root));
  const snap=snapshot({...audioScene,objects:[...audioScene.objects,music]});
  const manifest={...snap.job.manifest,art:'src/ai-test/index.tsx',components:[{name:'Bubble',version:1,props:{},content:{}}]};
  assert.throws(()=>approvedRegistry(root,snap,manifest),/草稿组件版本/);
  rememberArt(root,manifest);
  const preview={...snap,job:{...snap.job,manifest},registry:approvedRegistry(root,snap,manifest)};
  for(const id of ['music','fx']){
    const options={decoder:async()=>ramp(12),solo:[id]};
    const samples=await mixAudio(preview,options);
    assert(samples.some(v=>v!==0),id);
    assert.deepEqual(samples,await mixAudio(snap,options));
  }
});

test('精简混音与完整帧的父组、独奏、锚点和分段音量一致',async()=>{
  const {validateProject}=await import('../src/contract.mjs');
  const plan={...audioScene,objects:[...audioScene.objects,clip,music,
    {id:'extra',component:'Disc',name:'装饰',pivot:[30,30]}],
    regions:[{from:52,to:55,changes:[{path:['layers',audioScene.id,'edits','challenge','opacity'],value:35}]}]};
  const values=editLayers(plan,base,{challenge:{opacity:80}});
  const bound=validateProject(registry,{compositions:[plan]},values).get(plan.id);
  const media=frame=>frame.visuals.filter(v=>v.input.mediaFrame!==undefined).map(v=>v.input);
  for(const at of [0,4,51,52,54,55,56])for(const solo of [[],['extra'],['challenge'],['music'],['clip']]){
    const full=bound.frame(at,{},solo),audio=bound.audioFrame(at,solo);
    assert(!audio.rows.some(row=>row.id==='extra'));
    assert.deepEqual(audio.cues,full.cues);
    assert.deepEqual(media(audio),media(full));
  }
});

test('编辑会话按内容和格式复用源采样，保留音量、替换和淘汰行为',async()=>{
  const {sessionDecoder}=await import('../audio.mjs');
  let calls=0;
  const decode=sessionDecoder(async data=>{
    calls++;
    return Float32Array.of(data[0],data[0]);
  },16);
  const a=Buffer.from([1]);
  const read=(source,type='video/mp4')=>decode(source,undefined,type);
  const first=await read(a);
  assert.equal(await read(Buffer.from(a)),first);
  await read(a,'audio/wav');
  assert.equal(calls,2);
  a[0]=2;
  assert.equal((await read(a))[0],2);
  await read(Buffer.from([1]));
  assert.equal(calls,4);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(decode(a,controller.signal,'video/mp4'),{name:'AbortError'});
  let decodes=0;
  const decoder=sessionDecoder(async()=>{decodes++;return ramp(12)});
  const project=volume=>{
    const state=snapshot({...scene,objects:[{...clip,props:{...clip.props,volume}}]});
    state.assets.set('/assets/a.webm',['video/webm',Buffer.from([4])]);
    return state;
  };
  const original=await mixAudio(project(100),{decoder});
  const changed=await mixAudio(project(50),{decoder});
  assert.equal(decodes,1);
  assert.ok(original[0]!==0);
  assert.deepEqual(changed,original.map(value=>value/2));
});

test('失败和取消的媒体解码不进入缓存',async()=>{
  const {sessionDecoder}=await import('../audio.mjs');
  const controller=new AbortController();
  let calls=0;
  const decoder=sessionDecoder(async()=>{
    if(++calls===1)throw Error('bad media');
    if(calls===2)controller.abort();
    return null;
  });
  const data=Buffer.from('silent');
  await assert.rejects(decoder(data),/bad media/);
  await assert.rejects(decoder(data,controller.signal),{name:'AbortError'});
  assert.equal(await decoder(data),null);
  assert.equal(await decoder(data),null);
  assert.equal(calls,3);
});

test('直接跳转的源帧与完整时间轴一致，包含裁切、变速和越界',async()=>{
  const {validateProject}=await import('../src/contract.mjs');
  const plan={...scene,animationVersion:1,objects:[{...clip,timeMode:'stretch',props:{trimBefore:2,volume:50}}]};
  const bound=validateProject(registry,{compositions:[plan]},editLayers(plan,base,{clip:{out:10}})).get(plan.id);
  for(const at of [9,1,6,0,11,3,7]){
    const input=bound.frame(at).visuals[0]?.input;
    assert.deepEqual(bound.videoSample('clip',at),input&&{asset:input.asset,mediaFrame:input.mediaFrame});
  }
});

test('长片分块和单次混音在非整除帧率、循环与裁剪处的 WAV 字节完全相同',async()=>{
  const {mixChunks}=await import('../audio.mjs');
  const {wave,waveBlocks}=await import('../../scripts/render/pcm.mjs');
  const draft=editLayers(scene,base,{clip:{timeMode:'stretch',out:12},music:{opacity:50}});
  const snap=snapshot({...scene,fps:29},draft);
  const options={decoder:async id=>ramp(id==='music'?4:10)};
  const whole=await mixAudio(snap,options);
  const blocks=mixChunks(snap,{...options,blockFrames:3});
  const chunks=[];
  for await(const block of waveBlocks(blocks,whole.length,2))chunks.push(block);
  assert.equal(chunks.length,5);
  assert.deepEqual(Buffer.concat(chunks),wave(whole,2));
  const controller=new AbortController();
  const stream=mixChunks(snap,{...options,blockFrames:1,signal:controller.signal});
  await stream.next();
  controller.abort();
  await assert.rejects(stream.next(),/abort/i);
});

test('超过原整片混音缓冲区的静音工程保留全部采样，分块大小受限',async()=>{
  const {mixChunks}=await import('../audio.mjs');
  const snap=snapshot({...scene,duration:720*30,objects:[{id:'silent',name:'silent',component:'Group',group:true,pivot:[0,0],from:0,to:720*30}]});
  let total=0;
  for await(const block of mixChunks(snap)){
    assert(block.length<=15*48000*2);
    total+=block.length;
  }
  assert.equal(total,720*48000*2);
});

test('组件视频从源区间取音，仅混入所选实例',async()=>{
  const snap=snapshot(scene);
  snap.job.scene={...scene,duration:3};
  snap.job.componentExport={ids:['clip'],offset:2};
  const pcm=await mixAudio(snap,{decoder:async id=>{
    assert.equal(id,'clip');
    return ramp(10);
  }});
  assert.deepEqual(first(pcm),[1.5,2,2.5]);
});

test('换短音频后合法偏移实际解码出声，越界拒绝且允许同时修改偏移',async()=>{
  const {editProject}=await import('../src/edit.mjs');
  const {wave}=await import('../../scripts/render/pcm.mjs');
  const row={...music,mediaDuration:6,props:{loop:false,trimBefore:30},content:asset('audio','long.wav')};
  row.content.asset.options.push({name:'short',path:'short.wav',duration:.75});
  const s={...scene,objects:[row]},snap=snapshot(s);
  snap.assets.set('/assets/short.wav',['audio/wav',wave(new Float32Array(36000).fill(5000))]);
  const edit=operations=>editProject(registry,snap.job.manifest,base,s.id,0,operations);
  const change={op:'asset',id:'music',value:'short.wav'};
  assert.throws(()=>edit([change]),/起播位置/);
  snap.job.values=edit([change,{op:'layer',id:'music',value:{props:{trimBefore:22}}}]).values;
  const audio=await mixAudio(snap);
  assert(audio.slice(0,1600).some(v=>v>100));
  assert(!audio.slice(3200).some(Boolean));
});
