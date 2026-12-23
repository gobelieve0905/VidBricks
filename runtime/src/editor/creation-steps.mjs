import {button,el,input} from './forms.mjs';
import {layerGraph,layerFrame} from '../../../src/layers.mjs';
import {rangeValues} from '../guard.mjs';
import {ui} from '../../../src/language.mjs';

// The schematic is a transient canvas. Only the reviewed native document can
// reach the editor, even when a user navigates backward or switches versions.
export function creationSteps({scene,values,report,studio,safe,show,details,prompt}){
  const pane=el('section','creationSteps'),bar=el('div','versionList'),body=el('div');
  const labels=[ui('原型','Prototype'),ui('关键画面','Key frames'),ui('完整动画','Animation'),ui('精修','Refine')];
  const duration=scene.timing.duration;
  const open=button(ui('四步预览','Guided preview'),safe(()=>select(0)));
  pane.append(open,bar,body);
  async function select(i){
    show();
    open.hidden=true;
    bar.replaceChildren();body.replaceChildren();
    labels.forEach((label,j)=>{
      const b=button((j+1)+' '+label,safe(()=>select(j)));
      b.ariaPressed=String(j===i);
      bar.append(b);
    });
    const frames=[...new Set([0,...report.frames,duration-1])].filter(f=>f>=0&&f<duration).sort((a,b)=>a-b);
    if(i===0){
      const canvas=el('canvas'),scale=Math.min(320/scene.width,180/scene.height);
      canvas.width=Math.max(1,Math.round(scene.width*scale));canvas.height=Math.max(1,Math.round(scene.height*scale));
      canvas.style.maxWidth='100%';
      const ctx=canvas.getContext('2d'),scrub=input(0,'range',0,duration-1,1);
      const label=el('small');
      function draw(){
        const f=scrub.valueAsNumber,actual=rangeValues(scene,values,f);
        const nodes=layerFrame(layerGraph(scene,actual),actual,f).rows.filter(n=>n.visible&&!n.group&&!n.audio);
        ctx.fillStyle='#162346';ctx.fillRect(0,0,canvas.width,canvas.height);
        for(const n of nodes){
          const [x,y]=n.tr.pivot,[baseW,baseH]=n.size??[20,20],matrix=n.tr.matrix;
          const [w,h]=matrix?[Math.abs(matrix[0])*baseW+Math.abs(matrix[2])*baseH,Math.abs(matrix[1])*baseW+Math.abs(matrix[3])*baseH].map(v=>Math.max(3,v*scale)):[baseW*(n.tr.scaleX??n.tr.scale)*scale,baseH*(n.tr.scaleY??n.tr.scale)*scale].map(v=>Math.max(3,v));
          ctx.strokeStyle=n.logic?'#5aeec7':'#a5bffe';
          ctx.save();
          ctx.translate(x*scale,y*scale);
          ctx.rotate((n.tr.angle??0)*Math.PI/180);
          ctx.strokeRect(-w/2,-h/2,w,h);
          ctx.restore();
        }
        label.textContent=ui('线框示意 · 帧 ','Wireframe · Frame ')+f+' · '+nodes.length+ui(' 个可见对象',' visible objects');
      }
      scrub.oninput=safe(draw);draw();body.append(canvas,scrub,label);
    }else if(i===1){
      const strip=el('div','versionList');
      for(const f of frames)strip.append(button(ui('帧 ','Frame ')+f,safe(()=>{show();return studio.seekPreview(f);})));
      body.append(strip);
      await studio.seekPreview(frames[Math.floor(frames.length/2)]);
    }else if(i===2){
      const play=async()=>{show();await studio.seek(0);await studio.play();};
      body.append(button(ui('从头播放','Replay'),safe(play)),button(ui('暂停','Pause'),studio.pause));
      await play();
    }else{
      details.open=true;
      body.append(el('p','',ui('检查下方差异，或继续描述局部修改。','Review changes below or describe a local edit.')),
        button(ui('继续修改','Edit brief'),()=>prompt.focus()));
    }
  }
  return pane;
}
