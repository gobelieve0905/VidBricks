import {audioError} from './creation-sound.mjs';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {importMedia} from './media-library.mjs';
import {synth,stems} from './src/sound.mjs';

export function arrange(program,config){
  const sounds=new Map(),files=[...config.files],cache=new Map();
  const {fps,seconds}=config.settings;
  let duration=0;
  const used=new Set(program.objects.map(n=>n?.id)),split=new Map();
  const rows=program.objects.flatMap(row=>{
    if(row?.sound===undefined)return [row];
    const parts=stems(row.sound);
    if(parts.length===1)return [row];
    if(!row.id)throw Error('多声部音轨需要稳定的 id');
    const ids=[];
    split.set(row.id,ids);
    return parts.map((sound,i)=>{
      let id=row.id;
      if(i){
        const base=id+'-stem'+(i+1);
        id=base;
        for(let j=2;used.has(id);j++)id=base+'-'+j;
        used.add(id);
      }
      ids.push(id);
      const voice=sound.tracks[0];
      return {...row,id,sound,name:(row.name??row.id)+' · '+(voice.name||voice.wave)+' '+(i+1)};
    });
  });
  // Only expand timeline targets, never duplicate a simulation participant.
  function link(data){
    if(!split.size||!Array.isArray(data?.events))return data;
    return {...data,events:data.events.map(e=>Array.isArray(e?.targets)?
      {...e,targets:e.targets.flatMap(id=>split.get(id)??[id])}:e)};
  }
  program=link(program);
  for(const key of ['simulation','playback'])if(program[key])program={...program,[key]:link(program[key])};
  const objects=rows.map(row=>{
    if(row?.sound===undefined)return row;
    const {sound, ...layer}=row;
    if(row.kind!=='audio'||row.component||row.path||row.paths||row.content)throw Error('原创声音只用于无素材的 audio 层');
    const key=JSON.stringify(sound);
    if(!cache.has(key)){
      if(cache.size>=512)throw Error('单次独立合成素材超过 512 个，请复用相同声部');
      let bytes;
      try{bytes=Buffer.from(synth(sound));}
      catch(error){throw audioError(row,'sound',error.message);}
      duration+=bytes.readUInt32LE(40)/96000;
      if(duration>2048)throw Error('独立声部 PCM 总量超出 2048 秒');
      const name='VB-'+sound.kind+'-'+createHash('sha256').update(bytes).digest('hex').slice(0,24)+'.wav';
      const file={name,path:'Media/'+name,kind:'audio'};
      cache.set(key,file);sounds.set(file.path,bytes);files.push(file);
    }
    const file=cache.get(key);
    const length=Math.ceil(sounds.get(file.path).readUInt32LE(40)*fps/96000);
    const end=row.to??Math.round(seconds*fps);
    // A one-shot cannot play past the last PCM sample. Preserve intentional
    // cuts and loops. Never shorten the containing scene or stretch the hit.
    const to=layer.props?.loop||!Number.isSafeInteger(end)||end>Math.round(seconds*fps)||!Number.isSafeInteger(row.from??0)?
      end:Math.min(end,(row.from??0)+length-(layer.props?.trimBefore??0));
    if(sound.kind==='music')return {...layer,path:file.path,to};
    if(!row.anchor)return {...layer,path:file.path,to};
    layer.related=true;
    delete layer.kind;
    return {...layer,component:'AgentSfx',to,
      content:{asset:{kind:'audio',default:file.path,options:[{name:file.name,path:file.path}]}}};
  });
  return {program:{...program,objects},config:{...config,files},sounds,split};
}
export async function publishSounds(directory,manifest,sounds,scene,assets){
  const files=[];
  for(const [path,bytes] of sounds){
    const file=await importMedia(directory,manifest,path.slice(6),Readable.from(bytes));
    // A previously imported WAV may already exist under its original display name.
    if(file.path!==path){
      for(const row of scene.objects){
        const asset=row.content?.asset;
        if(!row.audio||asset?.default!==path)continue;
        asset.default=file.path;
        asset.options=[{name:file.name,path:file.path}];
      }
      const index=assets.indexOf(path);
      if(index>=0)assets[index]=file.path;
    }
    files.push(file);
  }
  return files;
}
