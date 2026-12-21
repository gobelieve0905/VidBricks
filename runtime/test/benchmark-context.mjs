// Offline only. Never import project modules, invoke Pi, render or apply edits.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {studioAgent} from '../../test/legacy/runtime/studio-agent.mjs';
import {listMedia,videoVersion} from '../media-library.mjs';
import {assetUrl} from '../src/scene.mjs';
import {assistant} from '../../test/legacy/runtime/assistant.mjs';
import {scopeFor,describeScope} from '../src/guard.mjs';
import {schema} from '../src/schema.mjs';
import {layerRequest} from '../../src/layer-api.mjs';

const [source,id='wreath:se',at='12']=process.argv.slice(2);
if(!source||!fs.lstatSync(source).isDirectory())throw Error('需要提供工程目录');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vb-context-'));
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
try{
  const digest=createHash('sha256');
  for(const file of ['vidbricks-project.json','vidbricks-refine.json']){
    const from=path.join(source,file);
    assert(fs.lstatSync(from).isFile());
    const data=fs.readFileSync(from);
    digest.update(data);
    fs.writeFileSync(path.join(directory,file),data);
  }
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-'+name+'.json')));
  const manifest=read('project'),values=read('refine'),scene=manifest.compositions[0];
  assert.equal(manifest.publicDir??'public','public');
  fs.cpSync(path.join(source,'public'),path.join(directory,'public'),{recursive:true,mode:fs.constants.COPYFILE_FICLONE,
    filter:file=>{const stat=fs.lstatSync(file);return stat.isFile()||stat.isDirectory();}});
  const frame=Number(at),query={composition:scene.id,frame};
  const layers=args=>layerRequest(directory,{...query,...args});
  const full=layers({}),page=layers({summary:true,limit:30}),target=layers({query:id});
  assert(full.rows.some(n=>n.id===id));
  const edit={revision:full.revision,operations:[{op:'move',id,value:[20,0]}]};
  const preview=layers(edit),delta=layers({...edit,changesOnly:true});
  const changed=preview.rows.filter((row,i)=>JSON.stringify(row)!==JSON.stringify(full.rows[i]));
  assert(changed.some(n=>n.id===id));
  if(delta.changesOnly)assert.deepEqual(delta.rows,changed);
  const matches=full.rows.filter(n=>[n.id,n.name,n.component].some(v=>v?.toLowerCase().includes(id.toLowerCase())));
  if(page.summary){
    assert.deepEqual(target.rows,matches);
    assert.equal(target.revision,full.revision);
  }
  const metrics={hash:digest.digest('hex'),objects:scene.objects.length,rows:full.rows.length,frame,
    oldTarget:Buffer.byteLength(JSON.stringify({...full,total:matches.length,offset:0,rows:matches.slice(0,50)},null,2)),
    oldFull:Buffer.byteLength(JSON.stringify(full,null,2)),oldPage:Buffer.byteLength(JSON.stringify({...full,total:full.rows.length,offset:0,rows:full.rows.slice(0,30)},null,2)),
    oldPreview:Buffer.byteLength(JSON.stringify(preview,null,2)),full:bytes(full),page:bytes(page),target:bytes(target),preview:bytes(delta),changed:changed.length};
  const state={job:{manifest},registry:schema(manifest)};
  const tasks=['selection','all','broad','focus'];
  const pair=['wreath:se','wreath:sw'];
  if(pair.every(id=>scene.objects.some(n=>n.id===id&&!n.group)))tasks.push('pair','staged');
  for(const task of tasks){
    const kind=task==='selection'?'selection':'all';
    const scope=scopeFor(scene,values,kind==='all'?{kind}:{kind,ids:[id]},frame);
    const readScope=task==='pair'?{...scope,ids:scope.ids.filter(id=>pair.includes(id))}:task==='focus'?{...scope,ids:[id]}:scope;
    const expected=JSON.parse(JSON.stringify(describeScope(scene,values,readScope,frame)));
    let detail=false;
    const stop=new Error('offline');
    try{
      await assistant({directory,state,signal:new AbortController().signal,report(event){
          if(event.phase==='render'){
            assert.notEqual(task,'broad');
            metrics[task]=task==='staged'?metrics.outline+metrics.details:0;
            throw stop;
          }
        },
        invoke:async({prompt})=>{
          const input=JSON.parse(prompt.split('\n').at(-1));
          if(input.outline){
            assert(['broad','staged'].includes(task));
            const restoredIndex=input.outline.flatMap(row=>{
              const [i,id,,,,from,to,,template]=row;
              const children=input.childrenByType?.[template]??[];
              return [row.slice(0,8),...children.map(([suffix,name,type],j)=>[i+j+1,id+suffix,name,i,type,from,to,0])];
            });
            assert.deepEqual(restoredIndex,expected.map((o,i)=>[i,o.id,o.name,o.parent==null?null:expected.findIndex(n=>n.id===o.parent),o.group?'组':o.component,o.from,o.to,o.keys?.length??0]));
            metrics.outline=Buffer.byteLength(prompt);
            detail=true;
            return JSON.stringify({read:[id]});
          }
          const restored=input.objects.map(({assetList,template,keyDefaults,keyTrack,...row})=>{
            if(keyTrack!==undefined){
              const [fields,...frames]=input.keyTracks[keyTrack];
              row.keys=frames.map(v=>Object.fromEntries(fields.map((name,i)=>[name,v[i]])));
            }
            return {
              ...input.common,...input.templates?.[template],...row,
              ...(keyDefaults?{keys:row.keys.map(k=>({...keyDefaults,...k}))}:{}),
              ...(assetList===undefined?{}:{assets:input.assetLists[assetList]})
            };
          });
          if(detail&&restored.length<expected.length){
            const ids=new Set([id]);
            for(let node=expected.find(o=>o.id===id);node;node=expected.find(o=>o.id===node.parent))ids.add(node.id);
            assert.deepEqual(restored,expected.filter(o=>ids.has(o.id)));
            metrics.details=Buffer.byteLength(prompt);
            if(task==='staged')return JSON.stringify({operations:[{op:'layer',id,value:{opacity:72}}]});
            detail=false;
            return '{"needsContext":true}';
          }
          assert.notEqual(task,'staged');
          assert.deepEqual(restored,expected);
          assert.deepEqual({ids:restored.map(n=>n.id),...input.scope},readScope);
          metrics[task]=Buffer.byteLength(prompt);
          if(task==='broad'&&metrics.outline)metrics.fallback=metrics.outline+(metrics.details??0)+metrics.broad;
          throw stop;
        }},
        {action:'refine',id:scene.id,frame,scope:kind==='all'?{kind}:{kind,ids:[id]},
          doc:{manifest,values},prompt:task==='pair'?'只把图层 '+pair.join('、')+' 的不透明度改为 72%，其他图层保持不变。':task==='focus'?'只把图层 '+id+' 的不透明度改为 72%，其他图层保持不变。':task==='broad'||task==='staged'?'调整全片布局，保持所有图层可编辑':'将 '+id+' 向右移动20像素'});
    }catch(error){if(error!==stop)throw error;}
    assert(metrics[task]>=0);
  }
  const media=listMedia(directory,manifest);
  const duration=scene.duration??scene.timing.duration;
  const settings={width:scene.width,height:scene.height,fps:scene.fps,seconds:duration/scene.fps,count:Math.min(6,duration)};
  const signal=new AbortController(),stop=new Error('offline generation');
  metrics.media=media.length;
  metrics.catalogHash=createHash('sha256').update(JSON.stringify(media)).digest('hex');
  metrics.videos=0;
  for(const file of media.filter(f=>f.kind==='video')){
    const url=assetUrl(file.path);
    const version=await videoVersion(directory,manifest,new Map(),url);
    const checksum=createHash('sha256');
    for await(const chunk of fs.createReadStream(path.join(directory,'public',file.path)))checksum.update(chunk);
    assert.equal(version,checksum.digest('hex'));
    metrics.videos++;
  }
  try{
    await studioAgent({directory,state,signal:signal.signal,report(){},invoke:async({prompt})=>{
      const payload=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"brief"')));
      const expanded=payload.files.flatMap(f=>{
        if(!f.run)return f.paths?f.paths.map(path=>({kind:f.kind,path:(f.dir??'')+path})):f;
        const {prefix,first,last,suffix,lexical}=f.run;
        const paths=Array.from({length:last-first+1},(_,i)=>prefix+(first+i)+suffix);
        return (lexical?paths.sort():paths).map(path=>({kind:f.kind,path}));
      });
      assert.deepEqual(expanded.map(f=>({name:f.path.split('/').at(-1),reference:false,required:false,...f})),
        media.map(f=>({...f,reference:false,required:false})));
      metrics.generation=Buffer.byteLength(prompt);
      signal.abort(stop);
      throw stop;
    }},{id:scene.id,doc:{manifest,values},newVideo:true,prompt:'用工程素材制作气泡爱心视频，保留独立可编辑图层',autoMedia:true,settings},media,{});
  }catch(error){if(error!==stop)throw error;}
  assert(metrics.generation>0);
  assert.deepEqual(read('refine'),values);
  console.log(JSON.stringify(metrics));
}finally{fs.rmSync(directory,{recursive:true,force:true});}
