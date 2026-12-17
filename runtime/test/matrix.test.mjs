import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {root} from '../build.mjs';
import {addEdition,production} from '../src/editions.mjs';
import {schema} from '../src/schema.mjs';
import {combinations,planRows,filename} from '../src/matrix.mjs';
import {inspectEdition} from '../src/preflight.mjs';
const master={manifest:readProjectManifest(root),values:readRefinement(root).values};
const id=master.manifest.compositions[0].id;

test('五种创意、四个画幅和十门语言支持筛选、去重和跨平台命名',()=>{
  let doc=master;
  for(const [axis,n] of [['variant',5],['size',4],['locale',10]])
    for(let i=1;i<=n;i++)doc=addEdition(doc,id,axis,axis+' : '+i,axis==='size'?{width:360,height:640}:{}).doc;
  const data=production(doc,id);
  const selected=Object.fromEntries(['variant','locale','size'].map(axis=>[axis,data[axis+'s'].map(v=>v.id)]));
  const choices=combinations(selected);
  assert.equal(choices.length,200);
  const rows=planRows(doc,id,choices);
  assert.equal(new Set(rows.map(row=>row.file)).size,200);
  assert(!rows.some(row=>row.file.includes(':')));
  assert.equal(new Set(planRows(doc,id,choices,'同名').map(row=>row.file)).size,200);
  assert.equal(combinations({...selected,locale:selected.locale.slice(0,2)}).length,40);
  assert.throws(()=>planRows(doc,id,[choices[0],choices[0]]));
  assert.throws(()=>planRows(doc,id,choices,'{unknown}'));
  assert.equal(filename('con'),'_con');
  assert.equal(filename('a/b:c*?'),'a-b-c--');
});
test('逐帧预检定位越界、缺素材、遮挡和文本问题',()=>{
  const changed=structuredClone(master);
  const scene=changed.manifest.compositions[0];
  const photo=scene.objects.find(n=>n.id==='scene:artwork');
  photo.pivot=[280,50];photo.size=[620,100];
  const result=inspectEdition(changed,id,{},schema(changed.manifest),{full:true,available:new Set(),
    measure:row=>row.content?.text?[{kind:'glyph',message:'缺字'}]:[]});
  assert.equal(result.checked,90);
  for(const kind of ['bounds','obscured','missing','glyph'])assert(result.issues.some(a=>a.kind===kind&&a.id&&a.frame>=0),kind);
});
test('很长的中文文件名保留消歧序号，非法版本参数会被拒绝',()=>{
  const {doc,item}=addEdition(master,id,'variant','开头');
  const rows=planRows(doc,id,[{},{variant:item.id}],'夏天'.repeat(60));
  assert.notEqual(rows[0].file,rows[1].file);
  for(const row of rows)assert.equal(filename(row.file.slice(0,-4))+'.mp4',row.file);
  assert.throws(()=>planRows(doc,id,[{variants:'1'}]));
});
