import {onlineLibrary} from './online-library.mjs';
import {libraryCache} from './library-cache.mjs';
import {rewardLayers} from './src/reward-renderer.mjs';

export const publicLibrary=onlineLibrary(undefined,undefined,{store:libraryCache(),ttl:6*3600000,timeout:7500});
const actions={
  bounce:/弹入|回弹|弹跳|q弹|bounce|squash|elastic/,pulse:/呼吸|心跳|脉冲|pulse|heartbeat/,
  glow:/光晕|发光|glow/,shake:/抖动|震动|振动|shake/,tap:/轻击|轻触|点击|按压|按住|按键|tap|click|press/,
  merge:/吸附|合成|融合|merge|snap/,coin:/金币|钱袋|coin|loot/,reward:/奖励|胜利|庆祝|reward|win/,
  clear:/消除|三消|match|clear/,hit:/撞|落物|重落|轻碰|磕碰|轻敲|拍击|击中|命中|impact|hit|collision/,
  rise:/升级|提升|升阶|level.?up|powerup|rise/,fail:/失败|失手|error|fail|miss/,
  unlock:/解锁|开箱|开启宝箱|unlock|jackpot/,swipe:/划动|滑动|swipe/,drag:/拖动|拖到|drag/,
  fadein:/淡入|显影|fade.?in/,fadeout:/淡出|消散|fade.?out/,water:/水滴|水珠|droplet/,
  bell:/铃声|钟声|bell/,tick:/滴答|计时|tick/,spark:/粒子|爆破|爆炸|burst|explosion/,
  select:/选中|选择|select/,confirm:/确认|confirm/,jump:/跳跃|jump/,slide:/滑入|slide.?in/
};
const materials={jelly:/果冻|软体|jelly/,glass:/玻璃|glass/,metal:/金属|钢铁|metal/,wood:/木|wood|plank/,
  liquid:/水滴|水珠|液体|liquid|water/,stone:/石头|石块|stone/,rubber:/橡胶|rubber/,plastic:/塑料|plastic/};
const qualities={soft:/柔软|柔和|soft/,heavy:/重撞|重落|沉重|厚重|heavy/,light:/轻盈|轻巧|轻敲|轻击|轻触|轻碰|light/,
  left:/向左|左侧|left/,right:/向右|右侧|right/,cartoon:/卡通|cartoon/,pixel:/像素|pixel/,real:/写实|realistic/};
const qualitiesOfSound={bright:/清脆|明亮|bright/,bass:/低沉|低频|bass/};
const opposites={heavy:'light',light:'heavy',left:'right',right:'left',real:'cartoon',cartoon:'real'};
const marks=(text,table)=>Object.keys(table).filter(k=>table[k].test(text));
const norm=v=>String(v??'').normalize('NFKC').toLowerCase().trim().slice(0,160);
const speech=/人声|语音|旁白|配音|voice|vocal|Ready|开始 Go|Correct|Hurry Up|Level Up|New High Score|Congratulations|Game Over|Time Over|Power Up/i;
const permitted=item=>['MIT','CC0-1.0'].includes(item.license)&&typeof item.author==='string'&&item.author.trim()&&
  (rewardLayers||item.kind!=='motion'||!item.id.startsWith('reward-'));

export function rankResources(input,items){
  if(!input||typeof input.query!=='string')return [];
  const query=norm(input.query),need=[query,norm(input.material),norm(input.style)].join(' ');
  if(query.length<2||!['motion','audio'].includes(input.kind))return [];
  const action=marks(query,actions),material=marks(need,materials),style=marks(need,qualities);
  const tone=input.kind==='audio'?marks(need,qualitiesOfSound):[];
  const avoid=(Array.isArray(input.avoid)?input.avoid:[input.avoid]).map(norm).filter(Boolean);
  const unknown=[input.style,input.material].map(norm).filter(v=>v&&!marks(v,materials).length&&
    !marks(v,qualities).length&&!(input.kind==='audio'&&marks(v,qualitiesOfSound).length));
  const matches=[];
  for(const item of items){
    if(item.kind!==input.kind||item.kind==='audio'&&speech.test(item.tags+' '+item.name)||(!item.local&&!permitted(item)))continue;
    const text=[item.name,item.tags,item.id].map(norm).join(' ');
    const has=(keys,table)=>keys.every(k=>table[k].test(text));
    if(avoid.some(word=>text.includes(word)||[actions,materials,qualities].some(table=>marks(word,table).some(k=>table[k].test(text)))))continue;
    // Unknown explicit qualifiers cannot be dropped just to get a match.
    if(unknown.some(v=>!text.includes(v)))continue;
    if(!has(material,materials)||!has(style,qualities))continue;
    const exact=query===norm(item.name)||query===item.id;
    if(!exact&&(action.length?!has(action,actions):!norm(item.name).includes(query)))continue;
    if(style.some(k=>opposites[k]&&qualities[opposites[k]].test(text)))continue;
    if(!exact&&action.includes('hit')&&!material.length&&marks(text,materials).length)continue;
    if(input.kind==='audio'&&/jingle|短句|配乐/.test(text)&&!exact&&!/配乐|短句|jingle/.test(query))continue;
    const ratio=input.duration>0&&item.duration>0?item.duration/input.duration:1;
    if(ratio>2||ratio<.35||item.kind==='audio'&&ratio>1.3)continue;
    const timbre=marks(text,qualitiesOfSound);
    if(tone.length&&timbre.length&&!tone.every(t=>timbre.includes(t)))continue;
    const toneUnknown=!!tone.length&&!timbre.length;
    const score=Math.round((exact?100:91)-(toneUnknown?8:0)+(item.local?3:0)-Math.abs(1-ratio)*18);
    if(score>=75)matches.push({item,score:Math.min(score,100),...(toneUnknown?{toneUnknown}: {})});
  }
  return matches.sort((a,b)=>b.score-a.score||Number(!!b.item.local)-Number(!!a.item.local)).slice(0,3);
}

export async function catalogFor(library,signal,timeout=8000){
  signal?.throwIfAborted();
  let timer;
  try{
    return await Promise.race([library({action:'catalog'}),new Promise(resolve=>{
      timer=setTimeout(()=>resolve(null),timeout);
    })]);
  }catch{return null;}finally{clearTimeout(timer);signal?.throwIfAborted();}
}

export function localRows(manifest,files=[]){
  const rows=[];
  for(const entry of manifest.resources?.portable??[])if(entry.effect){
    rows.push({id:entry.hash,name:entry.name,tags:entry.effect.type,kind:'motion',duration:entry.effect.duration,local:true,effect:entry.effect});
  }
  for(const file of files)if(file.kind==='audio'&&!file.excluded&&!file.referenceOnly&&!file.reference&&!file.required){
    const meta=manifest.resources?.assets?.[file.path];
    if(/^VB-/.test(file.name)&&!meta?.name)continue;
    if(!meta?.removed)rows.push({id:file.path,name:meta?.name??file.label??file.name,tags:[meta?.usage,file.usage,meta?.tags,file.tags].join(' '),kind:'audio',local:true,duration:file.duration});
  }
  return rows;
}

export async function searchCandidates(queries,local,library=publicLibrary,signal){
  if(!Array.isArray(queries)||!queries.length||queries.length>6)throw Error('每批需要 1–6 条资源用途');
  if(queries.some(q=>!q||typeof q.query!=='string'||!['motion','audio'].includes(q.kind)||
    q.query.length>96||Buffer.byteLength(JSON.stringify(q))>800))throw Error('每项需指定 motion 或 audio 及简短用途 query');
  const catalog=library&&await catalogFor(library,signal);
  const rows=local.concat(catalog?.items??[]);
  const results=queries.map(q=>rankResources(q,rows).map(({item,score,toneUnknown})=>{
    const info={id:item.id,name:item.name,from:item.local?'project':'public',duration:item.duration,score,
      license:item.license,version:item.version,...(!item.local?{catalogRevision:catalog.revision,contentKey:item.sha256?.slice(0,16)}:{}),
      ...(toneUnknown?{tone:'待试听'}:{})};
    return Buffer.byteLength(JSON.stringify(info))<=300?info:null;
  }).filter(Boolean));
  return {results,more:!catalog?'公开库不可用，按需要原创':undefined};
}
