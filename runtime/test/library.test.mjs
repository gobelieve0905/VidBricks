import {extendCatalog} from '../src/catalog.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateResources,editResources} from '../../src/resources.mjs';
import {contentValue} from '../../src/content.mjs';
import {layerGraph,editLayers} from '../../src/layers.mjs';
import {rangeValues} from '../src/guard.mjs';
import {assistantContext} from '../assistant-context.mjs';
import {copyInstances,indexLibrary,replaceMedia,usageTargets} from '../src/editor/library-model.mjs';
import {referenceScope} from '../src/editor/assistant-references.mjs';

const load=name=>JSON.parse(readFileSync(new URL('../../starter/vidbricks-'+name+'.json',import.meta.url)));
const current={manifest:load('project'),values:load('refine')};
const scene=current.manifest.compositions[0],id='scene:artwork';
const sunrise='artwork/sunrise.svg',night='artwork/night.svg';
const files=new Map([sunrise,night].map(path=>[path,{path,kind:'image'}]));
const bind=(s,v)=>({graph:layerGraph(s,v),describe:()=>({controls:[{key:'asset'}]})});
const bound=bind(scene,current.values);

test('resource metadata is optional and keeps names separate from file identities',()=>{
  assert.equal(validateResources().size,0);
  const doc=editResources(current,r=>{
    r.assets[sunrise]={name:'日出',tags:['自然'],folder:'插画/背景'};
    r.components.Tile={name:'卡片',assets:[night],preview:sunrise};
  });
  const data=doc.manifest.resources;
  assert.deepEqual(validateResources(data),new Set([sunrise,night]));
  const library=indexLibrary(scene,bound,current.values,files,data);
  assert.equal(library.assets.get(sunrise).rows.length,1);
  assert.equal(library.assets.get(night).rows.length,2);
  assert.equal(library.byLayer.get('cards:a:tile')[0].path,night);
  assert.equal(library.components.get('Tile').name,'卡片');
  assert.deepEqual(usageTargets({bound,draft:current.values},scene,library.assets.get(night),'all'),[]);
  for(const bad of [{folder:'../x'},{tags:['x','x']},{favorite:1},{preview:'track.mp3'}])
    assert.throws(()=>editResources(doc,r=>{r.assets[sunrise]=bad;}));
  assert.equal(doc.manifest.resources.assets[sunrise].name,'日出');
});

test('only the requested instance changes and a shot edit leaves the adjacent shot intact',()=>{
  const copied=copyInstances(scene,current.values,[id]);
  const duplicate=copied.ids[0],b=bind(scene,copied.values);
  const state={bound:b,current:{...current,values:copied.values},frame:10};
  const part={...scene,shots:[{from:0,to:45},{from:45,to:90}]};
  const f={kind:'image',path:'extra.svg',name:'新增'};
  const next=replaceMedia(state,part,[duplicate],f,sunrise,'shot');
  const changed=next.manifest.compositions[0];
  assert.equal(changed.objects.find(n=>n.id===id).content.asset.options.at(-1).path,f.path);
  const value=(layer,frame)=>contentValue(rangeValues(changed,next.values,frame),b.graph.nodes.get(layer),'asset');
  assert.equal(value(duplicate,44),f.path);
  assert.equal(value(duplicate,45),sunrise);
  assert.equal(value(id,44),sunrise);
  assert.deepEqual(next.values,copied.values);
  assert.throws(()=>replaceMedia(state,part,[duplicate],{kind:'audio',path:'clip.wav'}));
  const after=replaceMedia({...state,current:next},changed,[duplicate],files.get(night),sunrise,'all');
  const check=frame=>contentValue(rangeValues(after.manifest.compositions[0],after.values,frame),b.graph.nodes.get(duplicate),'asset');
  assert.equal(check(44),f.path);assert.equal(check(45),night);
});

test('component references use live instances in range and the server resolves actual IDs',()=>{
  const rows=[{id:'a',cutIn:0,cutOut:10},{id:'b',cutIn:10,cutOut:20}];
  const ctx={updateLibrary:{components:()=>[{key:'Tile',rows}]}};
  const ref={type:'component',token:'@【组件 · 卡片】',id:'Tile',ids:['forged']};
  const scope=referenceScope({kind:'range',from:10,to:20},[ref],ctx);
  assert.deepEqual(scope.targets,['b']);
  const body={doc:current,prompt:ref.token,references:[ref]};
  const objects=[{id:'a',component:'Tile'},{id:'b',component:'Tile'}];
  const resolved=assistantContext('',body,scene,{ids:['b']},objects);
  assert.deepEqual(resolved.references[0].ids,['b']);
  assert.throws(()=>assistantContext('',body,scene,{ids:['other']},objects));
});

for(const [kind,ext] of [['image','png'],['audio','wav'],['video','mp4']]){
  test('replace a single '+kind+' track without changing siblings or timing',()=>{
    const old='original.'+ext,path='new.'+ext;
    const tracks=['a','b'].map(id=>({id,name:id,component:{image:'Artwork',video:'Video',audio:'Music'}[kind],
      audio:kind==='audio',from:5,to:55,pivot:[80,90],props:{trimBefore:4,volume:65},
      ...(kind==='audio'?{}:{animation:{enter:{type:'fadeIn',duration:8}},
        keys:[5,40].map(f=>({f,x:f,y:0,scale:100,opacity:100,ease:'linear'}))}),
      content:{asset:{kind,default:old,options:[{path:old,name:old}]}}}));
    const part={...scene,objects:tracks};
    const doc={manifest:{compositions:[part]},values:{positions:{},scales:{}}};
    const result=replaceMedia({current:doc,bound:bind(part,doc.values)},part,['a'],{kind,path});
    const [a,b]=result.manifest.compositions[0].objects;
    assert.equal(contentValue(result.values,a,'asset'),path);
    assert.equal(contentValue(result.values,b,'asset'),old);
    assert.deepEqual({...a,content:tracks[0].content},tracks[0]);
    assert.deepEqual(b,tracks[1]);
  });
}

test('visual replacements follow each instance and preserve the original media and timing',async()=>{
  const {loadArt}=await import('./build.mjs');
  const {validateProject}=await import('../src/contract.mjs');
  const {default:registry}=await loadArt();
  const bindDoc=doc=>validateProject(extendCatalog(registry,doc.manifest),doc.manifest,doc.values).get(scene.id);
  const copied=copyInstances(scene,current.values,[id]);
  const duplicate=copied.ids[0];
  const doc={...current,values:copied.values};
  const crop={fit:'cover',x:20,y:70,zoom:120,zoomY:150};
  const video={kind:'video',path:'clip.webm',duration:1};
  const next=replaceMedia({current:doc,bound:bindDoc(doc)},scene,[duplicate],video,null,null,crop);
  const live=bindDoc(next);
  const frame=(at,key)=>live.frame(at).visuals.find(v=>v.row.id===key);
  assert.equal(frame(12,id).input.asset,sunrise);
  assert.equal(frame(12,id).input.crop,undefined);
  assert.equal(frame(12,duplicate).row.component,'Video');
  assert.equal(frame(12,duplicate).input.asset,video.path);
  assert.deepEqual(frame(12,duplicate).input.crop,crop);
  assert.equal(frame(62,duplicate).input.mediaFrame,29);
  assert.equal(frame(62,duplicate).input.props.volume,0);
  assert.throws(()=>bindDoc({...next,values:editLayers(scene,next.values,{[duplicate]:{crop:{...crop,zoom:0}}})}));
});

test('native video can be replaced with an image without playing its original audio',async()=>{
  const {loadArt}=await import('./build.mjs');
  const {validateProject}=await import('../src/contract.mjs');
  const {default:registry}=await loadArt();
  const part={...scene,objects:[{id:'film',component:'Video',name:'电影',pivot:[50,50],from:5,to:70,
    props:{trimBefore:4,volume:65},content:{asset:{kind:'video',default:'old.mp4',options:[{name:'old',path:'old.mp4'}]}}}]};
  const doc={manifest:{compositions:[part]},values:{positions:{},scales:{}}};
  const bindDoc=doc=>validateProject(registry,doc.manifest,doc.values).get(part.id);
  const next=replaceMedia({current:doc,bound:bindDoc(doc)},part,['film'],files.get(night));
  const visual=bindDoc(next).frame(12).visuals[0];
  assert.equal(visual.row.component,'Artwork');
  assert.equal(visual.input.mediaFrame,undefined);
  assert.equal(visual.input.asset,night);
  assert.deepEqual([visual.row.cutIn,visual.row.cutOut],[5,70]);
});

test('custom image sequence accepts video and restores its painter after saving',async()=>{
  const {schema}=await import('../src/schema.mjs');
  const {validateProject}=await import('../src/contract.mjs');
  const slot={kind:'image',default:'cards/0.jpg',options:[{name:'card',path:'cards/0.jpg'}]};
  const card={id:'card',name:'Card',component:'Sequence',size:[120,200],pivot:[70,110],
    from:10,to:85,props:{radius:18},content:{asset:slot}};
  const part={...scene,objects:[card,{...card,id:'locked',locked:true}]};
  const doc={manifest:{art:'src/art.jsx',componentVersions:{Sequence:1},components:[{
    name:'Sequence',version:1,legacy:true,props:{radius:{type:'number',default:18,editable:true,label:'radius'}},
    content:{asset:{type:'image',editable:true,label:'image'}}}],compositions:[part]},values:{positions:{},scales:{}}};
  const state=current=>({current,bound:validateProject(schema(current.manifest),current.manifest,current.values).get(part.id)});
  const clip={kind:'video',path:'replacement.mp4',duration:1};
  assert.throws(()=>replaceMedia(state(doc),part,['card','locked'],clip));
  assert.throws(()=>replaceMedia(state(doc),part,['card'],{kind:'audio',path:'music.wav'}));
  const saved=JSON.parse(JSON.stringify(replaceMedia(state(doc),part,['card'],clip)));
  const live=state(saved);
  const at=f=>live.bound.frame(f).visuals.find(v=>v.row.id==='card');
  assert.equal(at(17).input.mediaFrame,7);
  assert.equal(at(17).row.component,'Sequence');
  assert.equal(at(17).input.props.radius,18);
  assert.equal(at(17).input.props.volume,100);
  assert.equal(at(17).input.row.id,'card');
  assert.equal(at(17).input.asset,clip.path);
  assert.equal(at(67).input.mediaFrame,29);
  assert.equal(live.bound.graph.nodes.get('locked').component,'Sequence');
  const restored=state(replaceMedia(live,saved.manifest.compositions[0],['card'],{kind:'image',path:slot.default}));
  assert.equal(restored.bound.graph.nodes.get('card').component,'Sequence');
  assert.equal(restored.bound.videoSample('card',17),undefined);
  assert.equal(card.content.asset.options.length,1);
});

test('换源限定半开帧区间，跨剪点只改匹配的素材',()=>{
  const state={bound,current,frame:22};
  const initial=replaceMedia(state,scene,[id],files.get(night),sunrise,{kind:'range',from:22,to:30});
  const next=replaceMedia({...state,current:initial},initial.manifest.compositions[0],[id],
    {path:'other.svg',kind:'image'},sunrise,{kind:'range',from:20,to:32});
  const read=frame=>contentValue(rangeValues(next.manifest.compositions[0],next.values,frame),bound.graph.nodes.get(id),'asset');
  assert.deepEqual([19,20,21,22,29,30,31,32].map(read),[sunrise,'other.svg','other.svg',night,night,'other.svg','other.svg',sunrise]);
  assert.throws(()=>replaceMedia(state,scene,[id],files.get(night),sunrise,{kind:'range',from:29,to:19}),/区间/);
});
