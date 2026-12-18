import {textBoxCSS,textSpanCSS,textParts} from '../../../src/typography.mjs';
import {contentValue} from '../../../src/content.mjs';
import {checkText} from '../ready.ts';
import {ui} from '../../../src/language.mjs';
import {overflows,fitText} from '../text-fit.mjs';
import {lengthOf} from '../insert.mjs';

export function textWarnings(row,values,scene,text=contentValue(values,row,'text')) {
  if(!text||row.invisible)return [];
  const warnings=[];
  const box=document.createElement('div');
  const [width,height]=row.size??[scene.width,scene.height];
  const {base,parts,review}=textParts(row.typography??{basis:text,style:{},runs:[]},text,contentValue(values,row,'color'));
  Object.assign(box.style,textBoxCSS(base,!!row.fitSize),{position:'fixed',left:'-100000px',top:'0',visibility:'hidden',
    width:width+'px',height:height+'px',pointerEvents:'none'});
  for(const part of parts) {
    const span=document.createElement('span');
    span.textContent=part.text;Object.assign(span.style,textSpanCSS(part.style,!!row.fitSize));box.append(span);
    try{checkText(part.style.fontWeight+' 32px '+part.style.fontFamily,part.text);}
    catch(error){warnings.push({kind:'glyph',message:error.message});}
  }
  document.body.append(box);
  try {
    if(row.fitSize)fitText(box,row.fitSize);
    if(overflows(box))warnings.push({kind:'overflow',message:ui('文字溢出','Text overflows')+' · '+width+' × '+height});
    if(review)warnings.push({kind:'review',message:ui('局部排版待复核','Review formatting')});
  } finally {box.remove();}
  return warnings;
}
export function mediaWarnings(row,scene) {
  if(row.invisible||!row.mediaDuration)return [];
  const duration=lengthOf(scene);
  const available=row.mediaDuration-(row.props?.trimBefore??0)/scene.fps;
  const active=(row.cutOut-row.cutIn)/scene.fps;
  const excess=row.role==='voice'&&available>(duration-row.cutIn+1)/scene.fps;
  const short=!row.holdAfter&&!row.props?.loop&&row.component==='Video'&&available+1/scene.fps<active;
  if(excess||short)return [{kind:'duration',message:(excess?ui('配音超出画面','Voice exceeds picture'):ui('视频素材过短','Video is too short'))+
    ' · '+available.toFixed(2)+' s / '+active.toFixed(2)+' s'}];
  return [];
}
