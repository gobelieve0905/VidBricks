import assert from 'node:assert/strict';
import {test} from 'node:test';
import {eventFrame,timingPreview,validateTiming} from '../src/timing.mjs';
import {validateRefinement} from '../src/refine-store.mjs';

test('time events clamp offsets and retain old saved offsets unless superseded',()=>{
 const event={id:'scene:entry',name:'入场',base:40,min:20,max:55,range:[8,65]};
 assert.equal(eventFrame({},event,4),44);
 assert.equal(eventFrame({timing:{'scene:entry':-2}},event,4),38);
 assert.equal(eventFrame({timing:{'scene:entry':60}},event),55);
 assert.equal(JSON.parse(timingPreview({duration:80,events:[event]})['data-remotion-agent-timing']).version,1);
 assert.throws(()=>validateTiming({duration:80,events:[event,event]}),/无效时间事件/);
 assert.throws(()=>validateTiming({duration:80,events:[{...event,range:[8,80]}]}),/无效时间事件/);
 assert.deepEqual(validateRefinement({positions:{},landings:{'old:id':2},timing:{'scene:entry':6}}).timing,{'scene:entry':6});
 assert.equal(validateRefinement({positions:{},landings:{},timing:{'scene:entry':900000}}).timing['scene:entry'],900000);
 assert.throws(()=>validateRefinement({positions:{},landings:{},timing:{'scene:entry':Number.MAX_SAFE_INTEGER+1}}),/超出范围/);
 assert.doesNotThrow(()=>validateTiming({duration:30*60*60,events:[{id:'hour:title',name:'标题',base:0,min:0,max:30*60*60-1}]}));
});
