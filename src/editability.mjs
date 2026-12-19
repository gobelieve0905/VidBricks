import {bindScene} from '../runtime/src/contract.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {applyRefineOperations} from './refine-operations.mjs';
import {contentValue,record} from './content.mjs';
import {sourceText} from './files.mjs';

const name='vidbricks-checks.json';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const assert=(ok,message)=>{if(!ok)throw Error(message)};
const list=value=>Array.isArray(value)&&value.length>0&&value.every(id=>typeof id==='string'&&id.length);
function state(row,values){
  return [row.tr,row.alpha,row.visible,row.cutIn,row.cutOut,row.time,row.props,
    ...['text','color','asset'].map(field=>contentValue(values,row,field))];
}

// Replay each user request independently through the editor's operation and
// parameter validators. No drawing code, saving, or publishing is involved.
export function checkEditability(root,manifest,values){
  const input=sourceText(root,name);
  if(input===null)return;
  const checks=JSON.parse(input);
  assert(Array.isArray(checks)&&checks.length>0&&checks.length<=100,name+' 需要 1–100 条验收要求');
  const registry=schema(manifest),scenes=new Map(),passed=[],errors=[];
  for(const [i,test] of checks.entries()){
    try{
      assert(record(test),'需要验收对象');
      const {composition,id,op,value,frame,unchanged,follows}=test;
      assert(Object.keys(test).every(k=>['composition','id','op','value','frame','unchanged','follows'].includes(k)),'未知验收字段');
      const scene=manifest.compositions.find(s=>s.id===composition);
      assert(scene,'合成不存在');
      if(!scenes.has(scene))scenes.set(scene,bindScene(registry,scene,values));
      const bound=scenes.get(scene),{graph}=bound;
      const item=key=>{
        const row=graph.nodes.get(key);
        assert(row&&!row.removed,'图层不存在 '+key);
        return row;
      };
      const row=item(id);
      assert(!row.disabled,'图层已锁定');
      const at=frame??Math.floor((row.cutIn+row.cutOut-1)/2);
      assert(Number.isSafeInteger(at)&&at>=row.cutIn&&at<row.cutOut,'验收帧不在图层内');
      assert(unchanged===undefined||list(unchanged),'unchanged 需要图层 ID 列表');
      assert(follows===undefined||(op==='move'&&list(follows)),'follows 只适用于移动');
      const sample=sceneBinding=>new Map(sceneBinding.frame(at).rows.map(r=>[r.id,r]));
      const before=sample(bound);
      if(op==='group'||op==='anchor'){
        assert(!unchanged,'结构检查无需 unchanged');
        if(op==='group'){
          assert(row.group&&list(value),'需要父组 ID 和子层列表');
          for(const child of value)assert(item(child).parentId===id,'未直接归入该组 '+child);
        }else{
          const owner=item(value);
          assert(row.audio&&row.related&&row.anchor&&row.link===owner.link&&owner.id===row.anchorId,'音轨未绑定到指定对象');
        }
      }else{
        assert(['move','text','color','asset','props'].includes(op)&&value!=null,'无效的编辑操作或测试值');
        assert(!row.audio||op!=='move','音轨不能移动画面位置');
        const operation=op==='props'?{op:'layer',id,value:{props:value}}:{op,id,value};
        if(op==='props')assert(record(value)&&Object.keys(value).length>0,'缺少实例属性');
        const next=applyRefineOperations(values,[operation],{scene,objects:graph.all,events:scene.timing?.events??[],
          positionVersion:manifest.positionVersion,frame:at,validateOperation:bound.validateOperation}).values;
        const after=sample(bindScene(registry,scene,next));
        const old=before.get(id),now=after.get(id);
        if(op==='move'){
          const delta=key=>after.get(key).tr.pivot.map((x,k)=>x-before.get(key).tr.pivot[k]);
          const moved=delta(id);
          assert(moved.some(v=>v!==0)&&moved.every((v,k)=>Math.abs(v-value[k])<1),'画面位置未按要求改变');
          for(const child of follows??[]){
            item(child);
            assert(child!==id&&before.get(child).visible&&after.get(child).visible,'跟随对象在验收帧不可见 '+child);
            assert(delta(child).every((v,k)=>Math.abs(v-moved[k])<1e-6),'对象未跟随 '+child);
          }
        }else if(op==='props'){
          for(const [key,v] of Object.entries(value))
            assert(!same(old.props?.[key],v)&&same(now.props?.[key],v),'实例参数未改变 '+key);
        }else{
          assert(!same(contentValue(values,old,op),value)&&same(contentValue(next,now,op),value),'内容未改变');
        }
        for(const other of unchanged??[]){
          item(other);
          assert(same(state(before.get(other),values),state(after.get(other),next)),'影响了受保护图层 '+other);
        }
      }
      const needsRender=['move','props','color','text','asset'].includes(op);
      passed.push({composition,id,op,frame:at,...(needsRender?{value,needsRender,...(unchanged?{unchanged}:{}),...(follows?{follows}:{})}: {})});
    }catch(error){errors.push('#'+(i+1)+' '+(test?.id??'')+' '+(test?.op??'')+' · '+error.message)}
  }
  if(errors.length)throw Error(name+' 验收失败\n'+errors.join('\n'));
  return passed;
}
