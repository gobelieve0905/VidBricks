import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'vb-pi-branch-')));
Object.assign(process.env,{VIDBRICKS_HOME:home,VIDBRICKS_SYSTEM_PI:'off',VIDBRICKS_PI:path.join(home,'missing'),
  PI_CODING_AGENT_SESSION_DIR:path.join(home,'sessions')});
test.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
const {nativeTurn,transcript}=await import('../../test/legacy/pi-history.mjs');
const {workspaceTool}=await import('../../src/author-workspace.mjs');
const read=file=>fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
const message=(parentId,role,content)=>({id:randomUUID(),parentId,type:'message',message:{role,content},timestamp:new Date().toISOString()});

function fixture(){
  const directory=fs.mkdtempSync(path.join(home,'project-'));
  const session=randomUUID(),composition='LayeredScene',turns=[];
  const config={author:true,files:[{path:'sku.png'}],intent:{strategy:'free',user:{records:[]}}};
  function cwd(){return fs.mkdtempSync(path.join(home,'isolated-'));}
  function invoke(options,run){
    const {root=cwd(),settings={},...args}=options;
    fs.writeFileSync(path.join(root,'.studio.json'),JSON.stringify({...config,...settings}));
    return nativeTurn({cwd:root,studio:true,author:true,userBrief:'request',prompt:'full prompt',...args},
      directory,composition,session,turns,async data=>{
        const records=data.sessionFile?read(data.sessionFile):[];
        const context={root,persistent:true,owner:{}};
        const work=async(action,content)=>{
          const reply=await workspaceTool(context,'video_workspace',{action,path:'work/plan',content});
          return reply.content[0].text;
        };
        const append=(role,content)=>{
          const entry=message(records.length===1?null:records.at(-1).id,role,content);
          fs.appendFileSync(data.sessionFile,JSON.stringify(entry)+'\n');
          records.push(entry);
        };
        return run({data,work,append,records,root});
      });
  }
  async function send(text,options={},check=()=>{}){
    const piBranch=options.piBranch??{},run=options.runId??randomUUID();
    await invoke({...options,runId:run,piBranch,userBrief:text},async call=>{
      await check(call);
      call.append('user',[{type:'text',text:'full prompt'},{type:'image',data:text+'-image'}]);
      call.append('toolResult',[{type:'text',text:text+'-tool-data'}]);
      call.append('assistant',text+'-answer');
      await call.work('write',text);
    });
    const turn={composition,session,prompt:text,run,piLeaf:piBranch.leaf};
    turns.push(turn);
    return turn;
  }
  return {cwd,send,invoke};
}

test('局部编辑和选区不继承会话、附件、工具记录及工作文件，完整续作沿用原生分支',async()=>{
  const {send,invoke}=fixture();
  const old=await send('original');
  for(const options of [{settings:{local:true}},{settings:{adEdit:true}},{scopedHistory:true}]){
    await invoke(options,({data,root})=>{
      assert.equal(data.sessionFile,undefined);
      for(const name of ['.author-work.json','.research.json'])assert(!fs.existsSync(path.join(root,name)));
    });
  }
  await send('continue',{piBranch:{sourceRun:old.run}},async({records,work})=>{
    assert.deepEqual(transcript(records).map(t=>t.prompt),['original']);
    assert.match(JSON.stringify(records),/original-tool-data/);
    assert.equal(await work('read'),'original');
  });
});

test('回到旧版本仅重放锚点祖先，后续续写保留新分支，缺失锚点不猜测历史',async()=>{
  const {send,invoke}=fixture();
  const a=await send('first');
  await send('skipped');
  const c=await send('branch',{piBranch:{sourceRun:a.run}},async({records,work})=>{
    assert.deepEqual(transcript(records).map(t=>t.prompt),['first']);
    assert(!JSON.stringify(records).includes('skipped'));
    assert.equal(await work('list'),'[]');
  });
  await invoke({piBranch:{sourceRun:c.run}},async({records,work})=>{
    assert.deepEqual(transcript(records).map(t=>t.prompt),['first','branch']);
    assert.equal(await work('read'),'branch');
  });
  await invoke({piBranch:{sourceRun:'missing'}},async({records,work})=>{
    assert.equal(records.length,1);
    assert.equal(await work('list'),'[]');
  });
});

test('新视频、排除项、授权范围变化切断旧历史，同一制作请求多次调用只重置一次',async()=>{
  for(const mode of [{resetHistory:true},{settings:{intent:{user:{records:[{value:'exclude'}]}}}},{settings:{files:[]}}]){
    const {cwd,send,invoke}=fixture();
    const old=await send('forbidden');
    const options={...mode,root:cwd(),piBranch:{sourceRun:old.run}};
    await send('independent',options,async({records,work})=>{
      assert.equal(records.length,1);
      assert.equal(await work('list'),'[]');
    });
    await send('repair',options,async({records,work})=>{
      assert.deepEqual(transcript(records).map(t=>t.prompt),['independent']);
      assert.equal(await work('read'),'independent');
    });
    await invoke({...options,resetHistory:false},async({records,work})=>{
      assert.deepEqual(transcript(records).map(t=>t.prompt),['independent','repair']);
      assert.equal(await work('read'),'repair');
    });
    await invoke({resetHistory:true,piBranch:options.piBranch},async({records,work})=>{
      assert.equal(records.length,1);
      assert.equal(await work('list'),'[]');
    });
  }
});

test('尚未产生 Pi 消息就暂停时，仅向同授权任务恢复工作文件',async()=>{
  const {invoke}=fixture();
  await assert.rejects(invoke({userBrief:'unfinished',runId:'paused-run'},async({work})=>{
    await work('write','unfinished-study');
    throw Error('paused');
  }),/paused/);
  await invoke({userBrief:'unfinished',piBranch:{sourceRun:'paused-run',resumeStage:true}},async({work})=>{
    assert.equal(await work('read'),'unfinished-study');
  });
  await invoke({settings:{files:[]},userBrief:'unfinished',piBranch:{sourceRun:'paused-run',resumeStage:true}},async({work})=>{
    assert.equal(await work('list'),'[]');
  });
});

test('同一提示词、同一批原件在两个版本分别中断，按实际 runId 区分工作区和研究记录',async()=>{
  const {invoke}=fixture();
  for(const runId of ['first','second']){
    await assert.rejects(invoke({userBrief:'same',runId,resetHistory:true},async({data,work})=>{
      await work('write',runId);
      data.onModelEvent({type:'tool_execution_end',toolName:'video_pick',result:{
        details:{revision:runId,asset:'sku.png',frames:[{frame:0,seconds:0}]},content:[{type:'image',data:'sample'}]}});
      throw Error('paused');
    }),/paused/);
  }
  const resume=sourceRun=>({userBrief:'same',piBranch:{sourceRun,resumeStage:true}});
  await invoke(resume('second'),async({root,work})=>{
    assert.equal(await work('read'),'second');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root,'.research.json'),'utf8')).runId,'second');
  });
  await invoke(resume('first'),async({root,work})=>{
    assert.equal(await work('list'),'[]');
    assert(!fs.existsSync(path.join(root,'.research.json')));
  });
});

test('同会话首次请求互斥，外部追加内容时不覆盖历史及工作文件',async()=>{
  const {send,invoke}=fixture();
  await send('kept',{},async()=>{
    await assert.rejects(invoke({},()=>assert.fail()),/其他窗口/);
  });
  await assert.rejects(invoke({},async({records,append,work})=>{
    const dir=process.env.PI_CODING_AGENT_SESSION_DIR;
    const file=fs.readdirSync(dir).find(name=>name.endsWith('_'+records[0].id+'.jsonl'));
    const row=message(records.at(-1).id,'user','external');
    fs.appendFileSync(path.join(dir,file),JSON.stringify(row)+'\n');
    await work('write','conflict');
    append('user','conflict');
  }),/另一窗口/);
  await invoke({},async({records,work})=>{
    assert.deepEqual(transcript(records).map(t=>t.prompt),['kept','external']);
    assert.equal(await work('read'),'kept');
  });
});
