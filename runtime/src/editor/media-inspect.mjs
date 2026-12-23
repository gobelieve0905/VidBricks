import {assetUrl} from '../scene.mjs';
import {ui} from '../../../src/language.mjs';
import {el} from './forms.mjs';

// Only contiguous runs from the same physical and virtual folders form a sequence.
export function sequences(items){
  const groups=new Map(),result=new Map();
  for(const item of items){
    if(item.kind!=='image')continue;
    const match=item.path.match(/^(.*?)(\d{1,9})(\.[^.\/]+)$/);
    if(!match)continue;
    const [,prefix,number,ext]=match;
    const key=JSON.stringify([item.folder,prefix,ext.toLowerCase()]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({item,index:Number(number)});
  }
  for(const list of groups.values()){
    list.sort((a,b)=>a.index-b.index);
    let run=[];
    function flush(){
      if(run.length>=3)for(const item of run)result.set(item.key,run);
      run=[];
    }
    for(const [i,{item,index}] of list.entries()){
      if(i&&index!==list[i-1].index+1)flush();
      run.push(item);
    }
    flush();
  }
  return result;
}
export function peaks(buffer,bins=96){
  const levels=new Float32Array(bins);
  for(let c=0;c<buffer.numberOfChannels;c++){
    const channel=buffer.getChannelData(c);
    for(let i=0;i<channel.length;i++){
      const j=Math.floor(i*bins/channel.length);
      levels[j]=Math.max(levels[j],Math.abs(channel[i]));
    }
  }
  return [...levels];
}
const cache=new Map();
export async function waveform(path){
  if(cache.has(path))return cache.get(path);
  const response=await fetch(assetUrl(path));
  if(!response.ok||Number(response.headers.get('Content-Length'))>32*1024**2){
    await response.body?.cancel();throw Error('Media unavailable or too large');
  }
  const audio=await new OfflineAudioContext(1,1,12000).decodeAudioData(await response.arrayBuffer());
  const data={duration:audio.duration,levels:peaks(audio)};
  if(cache.size>=200)cache.delete(cache.keys().next().value);
  cache.set(path,data);
  return data;
}
const time=duration=>duration>0&&duration<1?Math.round(duration*1000)+' ms':Math.floor(duration/60)+':'+String(Math.floor(duration%60)).padStart(2,'0');
export function mediaCards(pause,error){
  let active,queue=Promise.resolve(),cleanups=[];
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting){
      observer.unobserve(target);
      queue=queue.then(()=>target.isConnected&&target.decode()).catch(()=>{});
    }
  });
  function stop(){active?.pause();active=undefined;}
  function reset(){stop();observer.disconnect();for(const clear of cleanups)clear();cleanups=[];}
  function attach(card,box,item,run,record){
    if(run){
      const img=box.querySelector('img');
      if(!img)return;
      let timer;
      const end=()=>{clearInterval(timer);img.src=assetUrl(item.path);};
      card.onmouseenter=()=>{
        let i=0;clearInterval(timer);
        timer=setInterval(()=>{i=(i+1)%run.length;img.src=assetUrl(run[i].path);},100);
      };
      card.onmouseleave=end;cleanups.push(()=>clearInterval(timer));
      card.append(el('span','mediaTime',run.length+ui(' 帧',' frames')));
      card.dataset.sequence=run.length;
    }else if(item.kind==='video'){
      const video=box.querySelector('video');if(!video)return;
      const duration=el('span','mediaTime');card.append(duration);
      video.loop=true;video.muted=true;video.playsInline=true;
      video.onloadedmetadata=()=>{duration.textContent=time(video.duration);video.currentTime=0;};
      card.onmouseenter=()=>{void video.play().catch(()=>{});};
      card.onmouseleave=()=>{video.pause();video.currentTime=0;};
      cleanups.push(()=>{video.pause();video.removeAttribute('src');});
    }else if(item.kind==='audio'){
      card.classList.add('soundCard');
      const badge=el('span','mediaTime'),play=el('span','listen','▶');
      play.title=ui('试听 / 暂停','Listen / Pause');play.role='button';play.tabIndex=0;
      play.setAttribute('aria-label',play.title);card.append(play,badge);
      play.onclick=e=>{
        e.stopPropagation();
        if(active?.dataset.key===item.path){stop();return;}
        stop();pause();record();
        const audio=new Audio(assetUrl(item.path));
        active=audio;audio.dataset.key=item.path;play.textContent='Ⅱ';
        audio.onpause=audio.onended=()=>{play.textContent='▶';if(active===audio)active=undefined;};
        audio.play().catch(err=>{audio.onpause();if(err.name!=='AbortError')error(err);});
      };
      play.ondblclick=e=>e.stopPropagation();
      play.onkeydown=e=>{if(e.key==='Enter'||e.code==='Space'){e.preventDefault();e.stopPropagation();play.click();}};
      box.decode=async()=>{
        try{
          const {levels,duration}=await waveform(item.path);
          if(!box.isConnected)return;
          const graph=el('canvas');graph.width=levels.length*3;graph.height=90;
          const ctx=graph.getContext('2d');ctx.fillStyle='#66cebf';
          const max=Math.max(.01,...levels);
          levels.forEach((v,i)=>{const h=Math.max(1,42*v/max);ctx.fillRect(i*3,45-h,2,h*2);});
          box.replaceChildren(graph);badge.textContent=time(duration);
        }catch{
          badge.textContent=ui('无波形','No peaks');
          const audio=new Audio();audio.preload='metadata';
          audio.onloadedmetadata=()=>{badge.textContent=time(audio.duration);};audio.src=assetUrl(item.path);
        }
      };
      observer.observe(box);
    }
  }
  return {attach,reset,stop};
}
