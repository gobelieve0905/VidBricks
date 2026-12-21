import test from 'node:test';
import assert from 'node:assert/strict';
import {editCoverage,optionalRead} from '../edit-coverage.mjs';
import {checkedSteps} from '../../test/legacy/runtime/repair-sampling.mjs';
import {localTransforms,transformContext} from '../edit-targets.mjs';

test('精修区分指令、只读参照、近似名称和排除项',()=>{
  const objects=['p1','p2','p10'].map(id=>({id}));
  const inspect=instruction=>editCoverage({instruction,objects});
  assert.deepEqual(inspect('把 p1 和 p2 一起向上移 3px').required,['p1','p2']);
  assert.deepEqual(inspect('将 p1 向上移动，参考 p2 的位置').required,[]);
  assert.deepEqual(inspect('把 p1 和 p2 对齐').mentioned,['p1','p2']);
  assert.deepEqual(inspect('让 p10 更明显').mentioned,['p10']);
  assert.deepEqual(inspect('把 p1 向左移动，p2 不动').required,['p1']);
  const payload={instruction:'只把标题和价格向右移动 6 像素',scope:{kind:'all'},conversation:[],references:[],
    objects:[{id:'main',name:'主标题'},{id:'bg',name:'标题 · 阴影'},{id:'tag',name:'价格'},...Array.from({length:260},(_,i)=>({id:'sprite'+i}))]};
  assert.equal(localTransforms(payload),undefined);
  assert.equal(transformContext(payload),undefined);
});

test('规划回复无效可以恢复，网络和取消错误须上抛',async()=>{
  assert.equal(await optionalRead(()=>{throw Object.assign(Error(),{invalidModelAnswer:true});}),null);
  for(const error of [Error('network'),new DOMException('取消','AbortError')]){
    await assert.rejects(optionalRead(async()=>{throw error;}),e=>e===error);
  }
});

test('只提高无法还原动作的纠错采样，保留线性采样，过于密集时拒绝',()=>{
  const steps=y=>checkedSteps({motion:{y}},32,{seconds:20,fps:30});
  assert.equal(steps('25*t'),32);
  assert(steps('30*sin(2*pi*16*t)')>=128);
  assert.throws(()=>steps('20*sin(2*pi*180*t)'),/无法还原/);
});
