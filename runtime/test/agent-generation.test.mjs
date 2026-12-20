import assert from 'node:assert/strict';
import test from 'node:test';
import {briefSettings,missingVideoSpecs} from '../src/brief.mjs';
import {mediaFamilies,previewCandidates} from '../src/media-families.mjs';
import {compileScene} from '../agent-scene.mjs';
import {layerGraph,editLayers,layerFrame} from '../../src/layers.mjs';

const defaults={width:640,height:360,seconds:3,fps:30,count:3};
const brief='参考@【素材 · Movie - 720 X 1280-12.mp4】 的构图和 @【素材 · other.mp4】 的动作。字母旋出，尺寸1080x1920，时长59s';
const config={id:'Test',settings:briefSettings(brief,defaults),brief,files:[]};
test('规格识别跳过引用文件名和片段时间，保护未指定的参数',()=>{
  assert.deepEqual(config.settings,{width:1080,height:1920,seconds:59,fps:30,count:12});
  assert.deepEqual(briefSettings('参考@【素材 · Movie - 720 X 1280-12.mp4】 第12秒，第2秒',defaults),defaults);
  assert.deepEqual(briefSettings('第1镜3秒，第2镜5秒，第3镜7秒',defaults),defaults);
  assert.deepEqual(briefSettings('竖屏，时长1分钟，24 fps\n改成横屏，时长改为5秒',defaults),
    {width:640,height:360,seconds:5,count:3,fps:24});
  assert.deepEqual(briefSettings('尺寸 720 × 1280，帧率 48，12秒，4个镜头',defaults),{width:720,height:1280,seconds:12,count:4,fps:48});
  assert.throws(()=>briefSettings('尺寸1081×1920',defaults),/偶数/);
});
const program={parts:{Badge:[{id:'disc',kind:'ellipse',size:[160,160]},{id:'letter',kind:'text',text:'A',size:[130,150]}]},
  objects:[{part:'Badge',id:'item-{i}',repeat:3,pivot:['w/2','500+i*220'],overrides:{letter:{text:'{i}'}},
    motion:{x:'100*sin(2*pi*t)',y:'-180*t',steps:32}}]};
test('复用组件独立分层，公式生成可编辑关键帧，编辑一个实例不改变另一个',()=>{
  const {scene}=compileScene(program,config);
  assert.equal(scene.objects.length,9);
  assert.equal(scene.timing.duration,1770);
  const first=scene.objects[0];
  assert.deepEqual(first.pivot,[540,500]);assert.equal(first.keys[8].x,100);
  assert.equal(first.keys.at(-1).f,1769);
  assert.equal(scene.objects[5].content.text,'1');
  const values=editLayers(scene,{positions:{},scales:{}},{'item-0:letter':{opacity:35}});
  const graph=layerGraph(scene,values);
  assert.equal(graph.nodes.get('item-0:letter').opacity,35);
  assert.notEqual(graph.nodes.get('item-1:letter').opacity,35);
  assert.equal(layerFrame(graph,values,first.keys[8].f).nodes.get('item-0:letter').tr.pivot[0],640);
});
test('拒绝模板、非法脚本、失配规格、静态替代、漏用选材和缺少视频分析',()=>{
  assert.throws(()=>compileScene({shots:[{}]},config),/objects/);
  assert.throws(()=>compileScene({...program,width:640},config),/规格/);
  for(const x of ['process.exit()','1/0','globalThis','Math.random()'])
    assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',motion:{x}}]},config),/表达式/);
  assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',text:'点击字母'}]},config),/动作/);
  assert.throws(()=>compileScene({objects:[{id:'a',kind:'text',keys:[{f:4},{f:3}]}]},config),/图层参数/);
  assert.throws(()=>compileScene(program,{...config,files:[{path:'bg.png',required:true}]}),/未使用/);
  assert.throws(()=>compileScene(program,{...config,files:[{path:'a.mp4',kind:'video',reference:true}]}),/需分析/);
});

const products=['shop/photo_10.png','shop/photo_02.png','shop/photo_01.png'];
const files=['decor.png','portrait.png',...products,'old/photo_03.png','shop/photo_04.mp4','icons/A.svg','icons/B.svg','icons/C.svg']
  .map(path=>({path,name:path,kind:path.endsWith('mp4')?'video':'image',required:products.includes(path)}));
test('同系列按目录和自然序聚合，附图优先必用、点名和不同系列',()=>{
  assert.deepEqual(mediaFamilies(files),[[...products].reverse(),['icons/A.svg','icons/B.svg','icons/C.svg']]);
  const sample=previewCandidates(files,new Set(['decor.png']),'portrait @【素材 · photo_02.png】');
  assert.equal(previewCandidates([...files,{name:'海岸',path:'img.png',kind:'image'}],new Set(),'制作海岸宣传片')[0].path,'img.png');
  assert.deepEqual(sample.slice(0,4).map(f=>f.path),['decor.png','portrait.png',products[0],'icons/A.svg']);
});
test('同系列商品逐件绑定为独立组，核对实例数和必用素材的有效图层',()=>{
  const options={...config,settings:defaults,files,brief:'商品陈列'};
  const display={parts:{Product:[{id:'photo',kind:'image',paths:products,size:[120,120]}]},
    objects:[{id:'card-{i}',part:'Product',repeat:3,pivot:['100+180*i',180]}],
    editableSets:[{name:'商品',prefix:'card-',count:3}]};
  const {scene,assets}=compileScene(display,options);
  assert.deepEqual(assets,products);
  const values=editLayers(scene,{positions:{},scales:{}},{'card-1':{opacity:30}});
  const graph=layerGraph(scene,values);
  assert.equal(graph.nodes.get('card-1').opacity,30);
  assert.notEqual(graph.nodes.get('card-2').opacity,30);
  for(const [i,path] of products.entries()){
    const photo=graph.nodes.get('card-'+i+':photo');
    assert.equal(photo.content.asset.default,path);
    assert.deepEqual(photo.content.asset.options.map(option=>option.path),products);
    assert.equal(photo.parentId,'card-'+i);
  }
  for(const set of [{count:4,prefix:'card-'},{count:2,ids:['card-1','card-1:photo']},{count:2,ids:['card-1','card-1']}]){
    assert.throws(()=>compileScene({...display,editableSets:[set]},options),/独立编辑/);
  }
  assert.throws(()=>compileScene({objects:[{id:'one',component:'Catalog'}],editableSets:[{prefix:'one',count:3}]},options),/独立编辑/);
  assert.throws(()=>compileScene({...display,editableSets:[],objects:[{...display.objects[0],repeat:2}]},options),/未使用指定素材/);
  assert.throws(()=>compileScene({...display,editableSets:[],objects:[{...display.objects[0],to:30,overrides:{photo:{motion:{opacity:0}}}}]},options),/独立编辑/);
  assert.throws(()=>compileScene({objects:[{id:'rack',kind:'group',to:10},{id:'pic',kind:'image',path:products[0],parentId:'rack',from:10}]},options),/未使用指定素材/);
});

test('新视频必须明确像素尺寸和成片总时长，参考文件、比例和局部时长不代填',()=>{
  for(const text of ['制作视频','竖屏 9:16，片头3秒','参考@【素材 · 1080x1920_20s.mp4】 第 5 秒','第一镜头 4 秒']){
    assert.deepEqual(missingVideoSpecs(text),{size:true,duration:true},text);
  }
  assert.deepEqual(missingVideoSpecs('尺寸和时长由你决定'),{size:false,duration:false});
  assert.deepEqual(missingVideoSpecs('尺寸按默认，画面自由创作'),{size:false,duration:true});
  assert.deepEqual(missingVideoSpecs('不要自行决定规格'),{size:true,duration:true});
  assert.deepEqual(missingVideoSpecs('720×1280，前 3 秒放标题'),{size:false,duration:true});
  assert.deepEqual(missingVideoSpecs('时长与商定一致，成片30秒'),{size:true,duration:false});
  assert.deepEqual(missingVideoSpecs(brief),{size:false,duration:false});
  assert.deepEqual(missingVideoSpecs('宽1080，高1920，时长1分30秒'),{size:false,duration:false});
  assert.equal(briefSettings('宽1080，高1920，时长1分30秒',defaults).seconds,90);
});

test('明确的输出尺寸优先于已有画布、素材名和后续按钮尺寸',()=>{
  const s=briefSettings('参考@【素材 · demo-720x1280.mp4】，把输出尺寸调整为 1920×1080，按钮尺寸200x200',{...defaults,width:1080,height:1920});
  assert.deepEqual([s.width,s.height],[1920,1080]);
});
