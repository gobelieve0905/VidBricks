import {resourceFacts} from '../src/resources.mjs';
import {hash} from '../src/files.mjs';
import {builtins} from './src/portable-part.mjs';
import {checkEffect,extractKeys,independentEffect,templates} from './src/effects.mjs';
import {cleanBrief} from './src/creation-requirements.mjs';

const normalized=s=>String(s??'').toLowerCase().replace(/\s/g,'');
const match=(text,name)=>name&&normalized(name).length>1&&normalized(text).includes(normalized(name));
function standalone(fx){
  const facts=resourceFacts({effect:fx});
  if(facts.requiresReview||facts.createsEvents||facts.invalid||facts.dependencies.resources.length)return;
  const fields=['id','name','type','version','keys','program','duration','delay','strength','color','count','seed','loop','squash','cycles'];
  return checkEffect(Object.fromEntries(fields.filter(k=>Object.hasOwn(fx,k)).map(k=>[k,fx[k]])));
}
function appearance(n,scene){
  if(n.group||n.audio||!builtins.has(n.component)||!n.pivot)return;
  const layer={id:'visual',name:'外观',component:n.component,pivot:n.pivot,from:0,to:scene.timing?.duration??n.to};
  for(const k of ['size','props','scalable','content','crop','typography','font'])if(n[k]!=null)layer[k]=structuredClone(n[k]);
  const asset=layer.content?.asset;
  if(asset)delete asset.options;
  return {layers:[{layer}],root:layer.id,width:scene.width,height:scene.height,fps:scene.fps,start:0,assets:[asset?.default,n.font].filter(Boolean)};
}

// Extract a single data capability. Never copy a parent graph or execute an
// imported drawing to recover a curve. Missing evidence is surfaced to the user.
export function extractReuse(doc,user,entries,previous){
  const text=cleanBrief(user.revisions.at(-1)??user.original);
  const request=text.match(/(?:只|仅)(?:想|要|需|希望)?(?:复用|提取|沿用|保留|借用|取|用|要)([^，。；,;\n]+)|(?:only (?:reuse|take)|reuse only) ([^,;.\n]+)/i);
  if(!request)return;
  const term=(request[1]??request[2]).trim();
  const template=templates.find(f=>match(term,f.name)||match(term,f.type)||match(term,f.id))??
    templates.find(f=>normalized(term).length>=2&&normalized(f.name).startsWith(normalized(term)));
  const kind=/外观|外形|造型|样式|appearance/i.test(term)?'appearance':/动作|运动|轨迹|motion/i.test(term)?'motion':'effect';
  if(!template&&!/外观|外形|造型|样式|动作|运动|轨迹|特效|效果|appearance|motion|effect/i.test(term)&&!entries.some(t=>t.effect&&match(term,t.name)))return;
  const exact=/完全一致|一模一样|原封不动|exact(?:ly)?/i.test(text);
  const matches=fx=>match(term,fx?.name)||match(term,fx?.id)||template&&fx?.type===template.type;
  const sources=[previous?.scene,...doc.manifest.compositions,...entries.filter(t=>Array.isArray(t.part?.layers)&&!t.part.drawing&&!resourceFacts(t).invalid).map(t=>({
    ...t.part,objects:t.part.layers.map(({layer,effects})=>({...layer,effects:effects??layer.effects}))}))].filter(Boolean);
  const make=(item,note)=>({item,note,exact:!note});
  for(const t of entries)if(kind==='effect'&&t.effect&&(match(term,t.name)||matches(t.effect))){
    const effect=standalone(t.effect);
    if(effect)return make({name:t.name,hash:t.hash,effect});
  }
  for(const scene of sources)for(const n of scene.objects??[]){
    const named=match(term,n.id)||match(term,n.name);
    if(kind!=='effect'&&!named)continue;
    let part,effect;
    if(kind==='appearance')part=appearance(n,scene);
    if(kind==='motion'&&n.keys?.length>1){
      effect=extractKeys(n.keys,scene.fps,'提取动作');
      effect.id='motion-'+hash(JSON.stringify(effect.keys)).slice(0,12);
    }
    if(kind==='effect')for(const fx of n.effects??[])if(matches(fx)){effect=standalone(fx);if(effect)break;}
    if(effect||part)return make({name:effect?.name??'提取外观',hash:'extract-'+hash(JSON.stringify(effect??part)).slice(0,12),part,effect});
  }
  if(template&&!exact&&kind==='effect')return make({name:template.name+'近似重建',hash:'approx-'+template.type,effect:independentEffect(template)},
    '未找到可独立复用的原始曲线，使用 '+template.name+' 近似重建。');
  throw Object.assign(Error('缺少可独立提取的原件，无法保证一致。请指定含可编辑属性的图层或效果 ID。'),{scopeConflict:true});
}
