import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import registry, {options} from '../src/art.tsx';
import {Fields} from '../src/Fields.tsx';
import {validateProject} from '../src/contract.mjs';
import {legacy} from './legacy.jsx';

const {manifest,scene,values} = await (await fetch('/input.json')).json();
const root = createRoot(document.querySelector('#stage'));
const variants = {jsx:legacy(scene),tsx:{registry,options}};
for (const item of Object.values(variants)) {
  item.bound = validateProject(item.registry,manifest,values).get(scene.id);
}

window.showFields = id=>{
  const {controls,parameters} = variants.tsx.bound.describe(id);
  flushSync(()=>root.render(<Fields id={id} controls={controls} change={op=>window.change=op}/>));
  return parameters;
};

window.seekFrame = async (at,variant='tsx')=>{
  const {bound,options} = variants[variant];
  const {rows,visuals,cues} = bound.frame(at,options);
  flushSync(()=>root.render(
    <div style={{position:'absolute',inset:0,overflow:'hidden',background:options.background}}>
      {visuals.map(({row,render:Part,input})=>{
        const {width,height} = input;
        const [x,y] = row.tr.pivot;
        return <div key={row.id} data-id={row.id} style={{position:'absolute',width,height,
          left:x-width/2,top:y-height/2,transform:'scale('+row.tr.scale+')',opacity:row.alpha,
          willChange:row.animation?'opacity':undefined}}><Part {...input}/></div>;
      })}
    </div>));
  await Promise.all([...document.images].map(img=>img.decode()));
  await document.fonts.ready;
  document.body.dataset.frame=String(at);
  return {rows:rows.map(({id,source,family,time,visible,alpha,cutIn,cutOut,props,motion})=>
    ({id,source,family,time,visible,alpha,cutIn,cutOut,props,motion})),cues,
    title:document.querySelector('[data-demo-title]')?.textContent,
    asset:document.querySelector('[data-demo-artwork]')?.getAttribute('src')};
};
