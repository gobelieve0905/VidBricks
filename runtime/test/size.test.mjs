import test from 'node:test';
import assert from 'node:assert/strict';
import {readProjectManifest} from '../../src/content-project.mjs';
import {readRefinement} from '../../src/refine-store.mjs';
import {root} from '../build.mjs';
import {projectView,addEdition,changeEdition,resetEdit} from '../src/editions.mjs';
import {preset,formats,checkFormat,checkRule} from '../src/reframe.mjs';
const original={manifest:readProjectManifest(root),values:readRefinement(root).values};
const scene=doc=>doc.manifest.compositions[0],id=scene(original).id;

test('画幅预设使用精确比例和偶数边长，拒绝无效边距及焦点',()=>{
  for(const format of formats) {
    const {width,height}=checkFormat(preset(format,720));
    const [a,b]=format.split(':').map(Number);
    assert.equal(width*b,height*a);
    assert.equal((height|width)&1,0);
  }
  assert.throws(()=>checkFormat({width:641,height:360}));
  assert.throws(()=>checkRule({focusX:101}));
  assert.throws(()=>checkRule({wrap:'yes'}));
});
test('自定义画幅锚点、边距、换行和图像焦点仅在所选画幅生效',()=>{
  const info={width:540,height:728,safe:5,rules:{
    'scene:artwork':{anchorX:'right',offsetX:44,anchorY:'bottom',offsetY:88,focusX:22,zoom:120},
    'scene:title':{wrap:false}}};
  const {doc,item}=addEdition(original,id,'size','货架',info),choice={size:item.id};
  const current=projectView(doc,id,choice);
  const photo=scene(current).objects.find(n=>n.id==='scene:artwork');
  assert.equal(photo.pivot[0],Math.round(540-44-photo.size[0]/2));
  assert.equal(photo.pivot[1],Math.round(728-88-photo.size[1]/2));
  assert.equal(photo.crop.x,22);assert.equal(photo.crop.zoom,120);
  assert.equal(scene(current).objects.find(n=>n.id==='scene:title').typography.style.wrap,false);
  const next=structuredClone(current);next.values.positions['scene:title']=[5,6];
  const updated=changeEdition(doc,id,choice,current,next);
  assert.deepEqual(projectView(updated,id,choice).values.positions['scene:title'],[5,6]);
  assert.equal(projectView(resetEdit(updated,id,choice),id,choice).values.positions['scene:title'],undefined);
  assert.equal(scene(doc).width,640);
  assert.deepEqual(doc.values,original.values);
});
