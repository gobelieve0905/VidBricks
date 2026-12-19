import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adCases,controls,evaluateAd} from './ad-cases.mjs';

for(const spec of adCases)test('T8.1 离线对照 '+spec.id,()=>{
  assert.match(spec.reference,/^<svg/);
  assert.equal(Buffer.from(spec.sound).toString('ascii',0,4),'RIFF');
  const [good,broken,weak]=controls(spec);
  assert.equal(evaluateAd(spec,good).review,'未评');
  assert.equal(evaluateAd(spec,good,[5,4,4,4,5]).technical,'通过');
  assert.equal(evaluateAd(spec,broken,[5,5,5,5,5]).technical,'失败');
  const low=evaluateAd(spec,weak,[1,4,2,3,4]);
  assert.equal(low.technical,'通过');
  assert.equal(low.review,'有低分项');
  assert.notEqual(weak.foreground,good.foreground);
  assert.throws(()=>evaluateAd(spec,good,[0,2,3,4,5]));
  if(spec.id==='merge'){
    good.sources[0]='ball-2';
    assert.deepEqual(evaluateAd(spec,good).failures,['同色五球']);
  }else assert.equal('sources' in good,false);
  weak.cues[0].frame++;
  assert.equal(evaluateAd(spec,weak).technical,'失败');
});

import {summarizeAds} from './ad-metrics.mjs';
test('T8.3 保留首次失败、重试、未知用量和未评样本，离线与真实分表',()=>{
  const row={mode:'offline',model:'fake',version:'1',platform:'mac',entry:'app',sample:'shop',start:10,
    attempts:[{checked:20,tokens:22,technical:false}],delivered:false};
  const ready={...row,id:'ok',status:'ready',direct:false,rounds:[true,false,true],delivered:true,
    attempts:[...row.attempts,{checked:85,usable:true,technical:true}]};
  const rows=[ready,...['failed','timeout','cancelled'].map(status=>({...row,id:status,status}))];
  const [a,b]=summarizeAds([...rows,{...ready,id:'other',mode:'live',direct:true}]);
  assert.deepEqual(a.first,{pass:0,total:4});
  assert.deepEqual(a.direct,{pass:0,total:1});
  assert.deepEqual(a.protected,{pass:0,total:1});
  assert.deepEqual(a.delivery,{pass:1,total:4});
  assert.deepEqual(a.previewMs,[75]);
  assert.deepEqual([a.failed,a.timeout,a.cancelled,a.unknownUsage,a.retries],[1,1,1,1,1]);
  assert.equal(b.direct.pass,1);
  assert.throws(()=>summarizeAds([ready,ready]));
});
