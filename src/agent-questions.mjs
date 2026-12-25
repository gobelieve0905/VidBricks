import {askUser,publicText} from './agent-connection.mjs';

// Keep the display copy separate from protocol keys. Labels are the native
// answer values for both Codex and Claude; descriptions are display-only.
export function choiceQuestion(item,{multiple=false,allowOther=false}={}){
  const options=item.options??[];
  if(!Array.isArray(options)||options.some(o=>typeof o?.label!=='string'||!o.label.trim()))return null;
  return {kind:'text',title:publicText(item.header),detail:publicText(item.question),
    choices:options.map(o=>o.label),descriptions:options.map(o=>[publicText(o.description),publicText(o.preview)].filter(Boolean).join('\n')),
    multiple,allowOther};
}

// One editor submission per native questionnaire. CLI integrations without
// a page UI still receive individual requests in protocol order.
export async function askPages(ctx,pages){
  if(pages.length>1&&ctx.confirm?.supportsPages){
    const values=await askUser(ctx,{kind:'text',pages});
    return Array.isArray(values)&&values.length===pages.length?values:null;
  }
  const answers=[];
  for(const page of pages){
    const value=await askUser(ctx,page);
    if(value==null)return null;
    answers.push(value);
  }
  return answers;
}

// No blanket "allow" for AskUserQuestion. One cancelled question cancels the
// whole request; duplicate keys cannot be faithfully represented by Claude.
export async function claudeAnswers(ctx,input){
  if(!Array.isArray(input?.questions)||!input.questions.length)return null;
  const answers=Object.create(null),pages=[];
  for(const item of input.questions){
    if(typeof item?.question!=='string'||!item.question.trim()||Object.hasOwn(answers,item.question))return null;
    const request=choiceQuestion(item,{multiple:item.multiSelect===true,allowOther:true});
    if(!request||request.multiple&&!request.choices.length)return null;
    pages.push(request);
    answers[item.question]=null;
  }
  const replies=await askPages(ctx,pages);
  if(!replies)return null;
  for(const [i,request] of pages.entries()){
    const item=input.questions[i],answer=replies[i];
    const values=Array.isArray(answer)&&request.multiple?answer:[answer];
    if(!values.length||values.some(v=>typeof v!=='string'||!v.trim()))return null;
    answers[item.question]=values.join(', ');
  }
  return {questions:input.questions,answers};
}

// Only accept flat, non-secret forms. No URL navigation or credential fields.
function formFields(schema){
  const fields=schema?.properties;
  if(schema?.type!=='object'||!fields||typeof fields!=='object'||Array.isArray(fields))return;
  const required=schema.required??[];
  if(!Array.isArray(required)||required.some(key=>!Object.hasOwn(fields,key)))return;
  const rows=[];
  for(const [key,f] of Object.entries(fields)){
    const sensitive=/password|secret|token|api[-_ ]?key|private[-_ ]?key|credential|credit.?card|card.?number|密码|密钥|令牌|验证码|银行卡/i;
    if(!f||f.writeOnly||sensitive.test([key,f.title,f.description,f.format].join(' ')))return;
    const multiple=f.type==='array',spec=multiple?f.items:f;
    if(!['integer','string','number','boolean'].includes(spec?.type))return;
    const entries=multiple?spec.anyOf:spec.oneOf;
    if(entries&&!Array.isArray(entries))return;
    const choices=entries?.map(o=>o?.const)??spec.enum;
    if((multiple||entries||choices!==undefined)&&(spec.type!=='string'||!Array.isArray(choices)||!choices.length||choices.some(v=>typeof v!=='string')))return;
    rows.push({key,title:publicText(f.title||key),description:publicText(f.description),required:required.includes(key),
      type:f.type,choices,labels:choices?.map((v,i)=>publicText(entries?.[i]?.title??spec.enumNames?.[i]??v)),
      initial:f.default,min:f.minimum,max:f.maximum,minLength:f.minLength,maxLength:f.maxLength,
      minItems:f.minItems,maxItems:f.maxItems,format:f.format});
  }
  return rows;
}

function validField(f,v){
  if(v===undefined)return !f.required;
  if(f.type==='array')return Array.isArray(v)&&new Set(v).size===v.length&&
    !(v.length<f.minItems||v.length>f.maxItems)&&v.every(x=>f.choices.includes(x));
  if(f.type==='boolean')return typeof v==='boolean';
  if(f.type==='string')return typeof v==='string'&&!(v.length<f.minLength||v.length>f.maxLength)&&(!f.choices||f.choices.includes(v));
  return Number.isFinite(v)&&(f.type!=='integer'||Number.isInteger(v))&&!(v<f.min||v>f.max);
}

export async function formAnswer(ctx,title,message,schema){
  const fields=formFields(schema);
  if(!fields)return {action:'decline'};
  const value=await askUser(ctx,{kind:'text',title,detail:publicText(message),fields});
  if(value==null)return {action:'cancel'};
  let content;
  try{content=JSON.parse(value);}catch{return {action:'decline'};}
  if(!content||typeof content!=='object'||Array.isArray(content)||
    Object.keys(content).some(k=>!fields.some(f=>f.key===k))||
    fields.some(f=>!validField(f,Object.hasOwn(content,f.key)?content[f.key]:undefined)))return {action:'decline'};
  return {action:'accept',content};
}
