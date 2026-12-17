import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reflow,styleRange,textParts,validTypography} from '../src/typography.mjs';
const source='限时 ¥69 起';
const price=styleRange(reflow(null,source),3,6,{color:'#ff6622',fontSize:36,fontWeight:900});
test('changing the price keeps prefix and suffix unstyled even across insertions and deletion',()=>{
  for(const n of ['129','699','9','8888','6.99']){
    const {parts}=textParts(price,'限时 ¥'+n+' 起','#ffffff');
    assert.deepEqual(parts.map(p=>p.text),['限时 ','¥'+n,' 起']);
    assert.equal(parts[1].style.color,'#ff6622');
    assert.equal(parts[0].style.color,'#ffffff');
    assert.equal(parts[2].style.fontSize,28);
  }
});
test('overlap, range resets, surrogate pairs, review fallback and invalid typography',()=>{
  const item=styleRange(price,4,8,{stroke:1});
  assert(validTypography(item));
  assert.equal(item.runs[1].style.stroke,1);
  assert.equal(item.runs[1].style.fontSize,36);
  assert.equal(styleRange(item,3,8,{}).runs.length,0);
  assert(reflow(price,'Only this weekend, from $129').review);
  assert(!reflow(price,'今天限时 ¥69 起，速来').review);
  const emoji=styleRange(reflow(null,'a🌘b'),2,3,{fontSize:18});
  assert.deepEqual(emoji.runs[0],{from:1,to:3,style:{fontSize:18}});
  for (const style of [{fontSize:-2},{fontFamily:'x;url()'},{gradient:'true'},{color:'red'},{angle:370},{textAlign:'x'}])
    assert.throws(()=>styleRange(price,0,0,style));
});
