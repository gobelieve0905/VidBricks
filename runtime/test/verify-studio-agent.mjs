// Real Pi RPC and rendering with an isolated, loopback-only tool-calling model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {shellPath} from '../../scripts/render/prepare.mjs';
import {studioAgent} from '../studio-agent.mjs';

const executable=process.argv[2];
assert(executable&&path.isAbsolute(executable));
const directory=path.resolve(import.meta.dirname,'../../starter');
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-'+name+'.json')));
const doc={manifest:read('project'),values:read('refine')};
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-agent-'));
process.env.VIDBRICKS_SHELL=shellPath();
process.env.HOME=process.env.USERPROFILE=process.env.PI_CODING_AGENT_DIR=process.env.VIDBRICKS_HOME=temp;
const program={name:'Test',components:[{name:'Star'}],checks:[{id:'letter',op:'text',value:'B',unchanged:['bg']}],objects:[{id:'bg',kind:'rectangle',size:['w','h'],props:{tint:'#254070',radius:0}},
  {id:'star',name:'Star',component:'Star',size:[200,200]},
  {id:'letter',kind:'text',text:'A',motion:{x:'100*sin(t*2*pi)',y:'-120*t'}}]};
const steps=[['video_assets',{}],['video_guide',{document:'grouping'}],['video_list',{}],
  ['video_read',{path:'vidbricks-project.json'}],['video_write',{path:'vidbricks-project.json',content:'{}'}],
  ['write',{path:'drawings/star.ts',content:"export const color='pink';"}],
  ['write',{path:'drawings/art.tsx',content:"import {color} from './star';export default {Star:()=> <div style={{background:color,width:130,height:90}}/>};"}],
  ['edit',{path:'drawings/star.ts',oldText:'pink',newText:'gold'}],
  ['ls',{}],['find',{pattern:'star.ts'}],['grep',{pattern:'gold'}],['read',{path:'drawings/star.ts'}],
  ['video_write',{path:'scene.json',content:JSON.stringify(program)}],
  ['video_patch',{patches:[{id:'bg',changes:{props:{tint:'#254580'}}},{id:'letter',changes:{motion:{steps:48}}}]}],
  ['video_check',{}]];
const queries=[],events=[],previews=[];
const server=http.createServer(async(req,res)=>{
  let body='';
  for await(const chunk of req)body+=chunk;
  const data=JSON.parse(body),i=queries.length;
  queries.push(data);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({
    id:'a'+i,object:'chat.completion.chunk',created:123456,model:'vb-local',
    choices:[{index:0,delta,finish_reason}]
  })+'\n\n');
  if(steps[i]){
    const [name,args]=steps[i];
    send({role:'assistant',tool_calls:[{index:0,id:'call_'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    send({},'tool_calls');
  }else{
    const audit=JSON.stringify(data.messages.at(-1)).includes('验收生成视频');
    send({role:'assistant',content:audit?'{"pass":true}':'Done'});send({},'stop');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  fs.writeFileSync(path.join(temp,'models.json'),JSON.stringify({providers:{vbtest:{
    api:'openai-completions',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'local-only',
    models:[{id:'vb-local',name:'Fixture',input:['text','image'],contextWindow:100000,maxTokens:8192}]
  }}}));
  const result=await studioAgent({directory,executable,signal:AbortSignal.timeout(60000),state:{registry:new Map()},
    report:e=>{if(e.phase==='request')assert.equal(e.model,'vbtest/vb-local');if(e.tool)events.push(e.tool);if(e.phase==='stagePreview')previews.push(e);}},
  {doc,id:'LayeredScene',production:'author',model:'vbtest/vb-local',prompt:'字母运动动画，尺寸1080x1920，时长59s',
    settings:{width:640,height:360,seconds:3,fps:30,count:3},autoMedia:true},[],{});
  assert.deepEqual(events,steps.map(s=>s[0]));
  const verified=previews.filter(p=>!p.draft);
  assert(verified.length>=2,'Expected Pi video_check and final local validation previews, got '+verified.length);
  assert(verified.every(p=>p.image.startsWith('iVBOR')&&p.frames.length>=5));
  for(const p of previews.filter(p=>p.draft))assert(p.image.startsWith('iVBOR')&&p.frames.length&&p.revision);
  assert.equal(result.drawings['drawings/star.ts'],"export const color='gold';");
  assert(queries[0].messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('vidbricks')));
  assert(!queries[0].tools.some(t=>t.function.name==='bash'));
  assert.equal(result.scene.timing.duration,1770);
  assert.equal(result.scene.width,1080);
  assert.equal(result.scene.height,1920);
  assert.equal(result.report.verified[0].id,'letter');
  assert.deepEqual(result.program.objects[0].props,{tint:'#254580',radius:0});
  assert.deepEqual(result.program.objects[2].motion,{...program.objects[2].motion,steps:48});
  assert(result.report.changed&&result.report.simulated);
  assert.equal(queries.length,steps.length+1,'No new model call for host-side verification');
  const context=JSON.stringify(queries.at(-1).messages);
  const skill=fs.readFileSync(new URL('../../skills/vidbricks/SKILL.md',import.meta.url),'utf8');
  assert(queries[0].messages.some(m=>JSON.stringify(m.content).includes(JSON.stringify(skill).slice(1,-1))));
  assert(context.includes('Star'));
  assert(context.includes('image/png')&&context.includes('simulated'));
  console.log('PASS real Pi, coding tools + Skill, restricted writes, rendered review, portrait 1770 frames');
}finally{
  server.closeAllConnections();server.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
