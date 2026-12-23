import {cleanBrief} from './src/creation-requirements.mjs';

// Creation intent, the permitted origin of media and network access are
// independent. Never let a later preference undo an explicit restriction.
export function reusePolicy(brief='',kind,strategy){
  const text=cleanBrief(brief).replace(/(?:不要|无需|不用|不要求)原创/g,'')
    .replace(/(?:不合适|不匹配|不符合要求|不符合|不满足|没有合适的|无匹配)(?:时|则|就|再|用|转|改用|走|选|才|要|必须|，|\s)*原创/g,'');
  const parts=text.split(/[，。；,;\n]+/);
  const offline=/离线|不联网|断网|禁网|(?:不|禁|别|勿|无须|无需).{0,8}(?:联网|上网|访问网络)|offline|no (?:network|internet)|without (?:network|internet)/i.test(text);
  const onlyProject=/(?:仅|只)[^，。；,;\n]{0,8}(?:本地|工程|项目|已有|现有|指定素材)|(?:local|project) only/i.test(text);
  const applicable=parts.filter(part=>{
    const sound=/音效|声音|声效|sfx|audio/i.test(part),visual=/画面|视觉|动效|动画|visual|motion/i.test(part);
    if(!kind||sound&&visual)return true;
    if(!sound&&!visual&&/配乐|音乐|旁白|music|narration/i.test(part))return false;
    return kind==='audio'?!visual:!sound;
  }).join('，');
  const denied=/(?:不|禁|别|勿|无须|无需)[^，。；,;\n]{0,12}(?:公开库|公共库|在线库|素材库|资源库|外部素材)|(?:no|without|avoid|don't|do not|never) (?:use )?(?:the )?(?:online|public|external|library)/i.test(applicable);
  const original=strategy==='free'||/不复用|原创|自行生成|自由创作|no reuse/i.test(applicable);
  const reason=offline?'已要求离线':onlyProject?'仅使用工程素材':denied?'已禁用公开库':original?'要求原创':undefined;
  return {public:!reason,project:!original,reason};
}
export function allowReuse(brief='',strategy){
  return reusePolicy(brief,undefined,strategy).public;
}

export const reuseHint='先完成原创，再按需在合成顶层写 resourcePlan:[{kind:"motion",target:"层ID",query:"果冻弹入",duration:0.6}]。audio 指向原创音效层或填 frame。宿主自动试用，最多6项，冲突留原创。需要查候选时可分批调用 video_resources({queries:[{kind,query}]})，详见 resource-selection。';

export function resourceNeeds(program,cues,prohibited=[],includeCues=true){
  const requested=Array.isArray(program.resourcePlan)?program.resourcePlan.slice(0,6):[];
  const rows=new Map((program.objects??[]).map(r=>[r.id,r]));
  const needs=new Map();
  for(const q of includeCues?[...requested,...cues]:requested){
    if(needs.size>=6)break;
    if(!q||!['motion','audio'].includes(q.kind)||typeof q.query!=='string'||q.query.trim().length<2||q.query.length>96||
      q.strength!==undefined&&(!Number.isFinite(q.strength)||q.strength<=0)||q.duration!==undefined&&(!Number.isFinite(q.duration)||q.duration<=0)||q.frame!==undefined&&!Number.isInteger(q.frame))continue;
    const target=q.target??(q.kind==='audio'&&cues.find(c=>c.frame===q.frame)?.target);
    const row=rows.get(target);
    if(!row||row.repeat||row.part||row.resourceId||row.effects?.length||needs.has(target))continue;
    if(q.kind==='audio'?!cues.some(c=>c.target===target)&&row.sound?.kind!=='sfx':
      row.audio||row.sound||row.kind==='audio'||row.kind==='group')continue;
    const avoid=[...prohibited,...(Array.isArray(q.avoid)?q.avoid.slice(0,8):[q.avoid])].filter(v=>typeof v==='string');
    needs.set(target,{...q,target,avoid});
  }
  return [...needs.values()];
}
