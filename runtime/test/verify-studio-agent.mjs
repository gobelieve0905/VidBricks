// An isolated CLI peer uses its own process and the public, per-turn bridge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installAuthor} from './offline-author.mjs';

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-native-studio-'));
const cwd=path.join(temp,'project'),executable=path.join(temp,'client.mjs');
delete process.env.VIDBRICKS_AGENT;
Object.assign(process.env,{VIDBRICKS_HOME:temp,VIDBRICKS_PI:executable,VIDBRICKS_SYSTEM_PI:'off',npm_config_offline:'true'});
try{
  const {createWithAgent}=await import('../../src/agent-task.mjs');
  fs.cpSync(path.resolve(import.meta.dirname,'../../starter'),cwd,{recursive:true});
  const read=name=>JSON.parse(fs.readFileSync(path.join(cwd,'vidbricks-'+name+'.json')));
  const doc={manifest:read('project'),values:read('refine')};
  const events=[],previews=[];
  installAuthor(executable,async({call,prompt})=>{
    const tool=async(name,args)=>{
      const result=await call(name,args);
      assert(!result.isError,result.content[0]?.text);
      return result;
    };
    assert(prompt.includes('字母运动动画'));
    assert((await tool('video_assets')).content.length);
    await tool('video_guide',{document:'grouping'});
    const denied=await call('video_write',{path:'vidbricks-project.json',content:'{}'});
    assert(denied.isError);
    const write=(path,content)=>tool('video_write',{path,content});
    await write('drawings/star.ts',"export const color='pink';");
    await write('drawings/art.tsx',"import {color} from './star';export default {Star:()=> <div style={{background:color,width:'100%',height:'100%'}}/>};");
    await write('drawings/star.ts',"export const color='gold';");
    assert.match((await tool('video_read',{path:'drawings/star.ts'})).content[0].text,/gold/);
    const program={name:'Test',width:1080,height:1920,seconds:59,fps:30,components:[{name:'Star'}],
      checks:[{id:'letter',op:'text',value:'B',unchanged:['bg']}],objects:[
        {id:'bg',kind:'rectangle',size:['w','h'],props:{tint:'#254070',radius:0}},
        {id:'star',name:'Star',component:'Star',size:[200,200]},
        {id:'letter',kind:'text',text:'A',motion:{x:'100*sin(t*2*pi)',y:'-120*t'}}]};
    await write('scene.json',JSON.stringify(program));
    await tool('video_patch',{patches:[{id:'bg',changes:{props:{tint:'#254580'}}},{id:'letter',changes:{motion:{steps:48}}}]});
    const source=JSON.parse((await tool('video_read',{path:'scene.json'})).content[0].text);
    assert.deepEqual(source.objects[2].motion,{...program.objects[2].motion,steps:48});
    await tool('video_check',{render:false});
    const frames=await tool('video_pick',{source:'draft',frames:[37,1203]});
    assert.equal(frames.content.filter(b=>b.type==='image').length,2);
    return '完成';
  });
  const result=await createWithAgent({agent:'pi',cwd,executable,signal:AbortSignal.timeout(240000),
    model:'vbtest/vb-local',prompt:'字母运动动画，尺寸1080x1920，时长59s',
    report:e=>{if(e.phase==='request')assert.equal(e.model,'vbtest/vb-local');if(e.phase==='tool')events.push(e.tool);if(e.phase==='stagePreview')previews.push(e);}},
    {doc,id:'LayeredScene'});
  const scene=result.draft.next.manifest.compositions[0];
  assert.equal(result.answer,'完成');
  assert.deepEqual([scene.width,scene.height,scene.timing.duration],[1080,1920,1770]);
  assert.equal(scene.objects.find(o=>o.id==='bg').props.tint,'#254580');
  assert([...result.draft.sources.values()].some(s=>s.includes("color='gold'")));
  assert.deepEqual(events.filter(n=>n==='video_pick'),['video_pick']);
  assert(previews.some(p=>p.frames.includes(1203)&&p.image.startsWith('iVBOR')));
  assert.deepEqual(read('project'),doc.manifest);
  console.log('PASS · native Studio peer, 59 seconds, multi-file TSX, patch and observation');
}catch(error){
  if(fs.existsSync(executable+'.log'))console.error(fs.readFileSync(executable+'.log','utf8'));
  throw error;
}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
