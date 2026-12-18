import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateResources,editResources} from '../../src/resources.mjs';
import {contentValue} from '../../src/content.mjs';
import {layerGraph} from '../../src/layers.mjs';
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
