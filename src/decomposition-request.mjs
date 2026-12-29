// User-facing intake for turning an already-created media asset into a
// VidBricks project. This module is independent of Agent transport so
// internal and external Agents can ask the same questions.

export const decompositionLevelOptions=Object.freeze([
  Object.freeze({value:'L0',label:'仅保留原视频',description:'导入原视频并保持画面和声音，不承诺逐元素编辑。'}),
  Object.freeze({value:'L1',label:'按场景和主要图层拆解',description:'识别镜头、场景和主要区域，复杂对象可以继续保留在原视频中。'}),
  Object.freeze({value:'L2',label:'按主要元素拆解',description:'文字、图片、形状和主要对象尽量独立成层，未识别对象保留原视频基底。'}),
  Object.freeze({value:'L3',label:'深度拆解并跟踪',description:'逐对象识别、跨帧跟踪、写入关键帧并验证逐元素编辑响应。'})
]);

export const decompositionSourceOptions=Object.freeze([
  Object.freeze({value:'auto',label:'由 Agent 判断',description:'有可靠代码源时优先使用，没有代码源时按视频画面拆解。'}),
  Object.freeze({value:'code-aware',label:'优先使用代码源',description:'保留并读取生成视频的代码源，尽量按代码结构重建。'}),
  Object.freeze({value:'hybrid',label:'代码源和视频都保留',description:'同时保留代码源和视频基底，代码无法表达的部分继续使用视频。'}),
  Object.freeze({value:'pixel-only',label:'只按视频画面拆解',description:'不读取代码源，只根据最终视频的画面和声音进行识别。'})
]);

const levelValues=new Set(decompositionLevelOptions.map(option=>option.value));
const sourceValues=new Set(decompositionSourceOptions.map(option=>option.value));
const levelMatchers=[
  [/\bL0\b|仅保留(?:原视频|视频)|保真导入|只导入/i,'L0'],
  [/\bL1\b|按场景|主要图层|镜头和场景/i,'L1'],
  [/\bL2\b|按(?:主要)?元素|逐元素|独立成层/i,'L2'],
  [/\bL3\b|深度拆解|逐对象|跨帧跟踪|完整拆解/i,'L3']
];
const sourceMatchers=[
  [/只按(?:最终)?视频(?:画面)?|像素(?:拆解|识别)|不(?:读取|使用|保留)代码源|pixel[- ]only/i,'pixel-only'],
  [/代码源和视频(?:都)?保留|保留生成代码.*(?:同时|都).*原视频|代码.*视频.*(?:同时|都)|code[- ]and[- ]video|hybrid/i,'hybrid'],
  [/优先(?:使用|读取|保留)代码源|按代码(?:结构|源)|保留并读取.*代码|code[- ]aware/i,'code-aware'],
  [/自动判断|由 Agent 判断|有代码.*优先|auto/i,'auto']
];

export function isDecompositionRequest(prompt='') {
  const text=String(prompt??'').normalize('NFKC');
  if(/(?:不要|无需|不用|禁止|别|不做)\s*(?:拆解|分解|拆分)/i.test(text))return false;
  const productRoute=/(?:转(?:成|为)\s*(?:Vid\s*Bricks|VidBricks)?\s*(?:工程|项目)|导入\s*(?:到|进)?\s*Vid\s*Bricks|make\s+.*editable\s+project)/i.test(text);
  if(productRoute)return true;
  const media=/视频|图片|图像|照片|画面|帧|媒体|代码视频|\b(?:video|image|picture|media)\b/i.test(text);
  if(!media)return false;
  if(/\bdecompose\b/i.test(text))return true;
  if(/\bL[0-3]\b/i.test(text)&&/(?:代码源|像素|code-aware|hybrid|pixel-only)/i.test(text))return true;
  return /拆解|分解|拆分/i.test(text);
}

// User-facing routing is transport independent. Ordinary work stays with the
// native Agent, while explicit media decomposition enters the VidBricks path.
export function resolveAgentRequestMode(prompt='',{level,sourceMode,codeSourceAvailable,decompositionRequested=false}={}) {
  const requested=decompositionRequested===true||isDecompositionRequest(prompt);
  if(!requested)return {mode:'native',freeCreation:true,requested:false,needsQuestion:false};
  const intake=decompositionIntake({prompt,level,sourceMode,codeSourceAvailable,decompositionRequested:true});
  return {mode:'decompose',freeCreation:false,requested:true,needsQuestion:intake.needsQuestion,
    ...(intake.level===undefined?{}:{level:intake.level}),
    ...(intake.sourceMode===undefined?{}:{sourceMode:intake.sourceMode}),
    questions:intake.questions};
}

function firstMatch(matchers,text) {
  return matchers.find(([pattern])=>pattern.test(text))?.[1];
}

export function parseDecompositionChoices(prompt='') {
  const text=String(prompt??'').normalize('NFKC');
  return {level:firstMatch(levelMatchers,text),sourceMode:firstMatch(sourceMatchers,text)};
}

function optionQuestion({id,title,question,options}) {
  return {id,kind:'choice',title,question,options:options.map(option=>({value:option.value,label:option.label,description:option.description})),multiple:false};
}

// codeSourceAvailable is tri-state. Undefined means the workspace has not
// been inspected yet and the Agent must ask before choosing a source mode.
// False means inspection established that no source code is available.
export function decompositionIntake({prompt='',level,sourceMode,codeSourceAvailable,decompositionRequested=false}={}) {
  const requested=decompositionRequested===true||isDecompositionRequest(prompt);
  if(!requested)return {requested:false,needsQuestion:false,level,sourceMode,questions:[]};
  const parsed=parseDecompositionChoices(prompt);
  const resolvedLevel=level??parsed.level;
  const resolvedSourceMode=sourceMode??parsed.sourceMode;
  if(resolvedLevel!==undefined&&!levelValues.has(resolvedLevel))throw Error('拆解层级应为 L0、L1、L2 或 L3');
  if(resolvedSourceMode!==undefined&&!sourceValues.has(resolvedSourceMode))throw Error('代码源处理方式无效');
  const questions=[];
  if(!resolvedLevel)questions.push(optionQuestion({id:'level',title:'拆解程度',question:'你希望把这个视频或图片拆解到什么程度？',options:decompositionLevelOptions}));
  if(!resolvedSourceMode&&codeSourceAvailable!==false){
    questions.push(optionQuestion({id:'sourceMode',title:'代码源处理',question:codeSourceAvailable===true?'生成源代码可用。你希望如何处理它？':'是否保留并使用生成这个视频的代码源？',options:decompositionSourceOptions}));
  }
  return {requested:true,level:resolvedLevel,sourceMode:resolvedSourceMode,codeSourceAvailable,needsQuestion:questions.length>0,questions};
}

export function decompositionQuestionText(intake) {
  if(!intake?.needsQuestion)return '';
  return ['开始拆解前，请先确认以下选项。回复时可以写成“按 L3 拆解，代码源和视频都保留”。',...intake.questions.map(question=>[
    `${question.title}：${question.question}`,
    ...question.options.map(option=>`${option.value} · ${option.label}：${option.description}`)
  ].join('\n'))].join('\n\n');
}

export function resolveDecompositionChoices({level,sourceMode='auto',codeSourceAvailable}={}) {
  if(!levelValues.has(level))throw Error('拆解层级应为 L0、L1、L2 或 L3');
  if(!sourceValues.has(sourceMode))throw Error('代码源处理方式无效');
  if(sourceMode==='code-aware'&&codeSourceAvailable===false)throw Error('选择优先使用代码源，但当前没有可用代码源');
  return {level,sourceMode,codeSourceAvailable};
}

export function decompositionSourcePlan({sourceMode='auto',codeSource,codeSourceAvailable}={}) {
  if(!sourceValues.has(sourceMode))throw Error('代码源处理方式无效');
  const available=codeSourceAvailable??(typeof codeSource==='string'&&codeSource.trim()?true:undefined);
  if(sourceMode==='code-aware'&&available===false)return {mode:'pixel-only',codeSourceAvailable:false,keepSourceVideo:true,action:'pixel-analysis'};
  return {
    mode:sourceMode,
    codeSource:typeof codeSource==='string'&&codeSource.trim()?codeSource.trim():undefined,
    available,
    // Only an explicit hybrid choice keeps the baked video visible beneath
    // rebuilt layers. Auto preserves the historical reconstruct behavior and
    // lets the selected source strategy decide whether the anchor is hidden.
    keepSourceVideo:sourceMode==='hybrid',
    ...(sourceMode==='code-aware'?{fallback:'hybrid'}:{}),
    action:sourceMode==='pixel-only'?'pixel-analysis':sourceMode==='code-aware'?'code-reconstruction':sourceMode==='hybrid'?'code-and-video':'auto'
  };
}
