import {production,translationTable} from './src/editions.mjs';
import {translateBatch} from './src/localization.mjs';

export async function translate(ctx,body) {
  const {doc,id,locale,onlyNew,prompt}=body;
  const item=production(doc,id).locales.find(v=>v.id===locale);
  if(!item)throw Error('请选择目标语言');
  let translations=item.translations??{};
  const rows=translationTable(doc,id).filter(row=>{
    const saved=translations[row.key];
    return row.text&&!row.protected&&!row.literal&&!saved?.locked&&(!onlyNew||saved?.source!==row.text);
  });
  const brief=[
    '你负责当前作品的本地化。逐条翻译成指定语言，遵守 brief。保持原意、品牌、数字、货币及变量，文字要短，适合原字号和节奏。',
    '仅输出 {"items":[{"key":"原编号","text":"译文"}]}。所有编号必须一一对应，不可增加省略任何一项。'
  ].join('\n');
  const glossary=typeof item.glossary==='string'?item.glossary.trim():'';
  const instruction=glossary?brief+'\n术语表 glossary 仅提供原文与指定译法，按语言和上下文使用其中适用的译法。':brief;
  for(let i=0;i<rows.length;i+=28) {
    const batch=rows.slice(i,i+28);
    const items=batch.map(({key,text,name})=>({key,text,name}));
    translations=await ctx.ask(ctx,instruction,{language:item.name,brief:prompt,items,...glossary?{glossary}:{}},answer=>translateBatch(translations,batch,answer));
  }
  return {translations,count:rows.length};
}
