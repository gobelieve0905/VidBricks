import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {importMedia} from './media-library.mjs';
import {synth} from './src/sound.mjs';

export function arrange(program,config){
  const sounds=new Map(),files=[...config.files],cache=new Map();
  const {fps,seconds}=config.settings;
  let duration=0;
  const objects=program.objects.map(row=>{
    if(row?.sound===undefined)return row;
    const {sound, ...layer}=row;
    if(row.kind!=='audio'||row.component||row.path||row.paths||row.content)throw Error('原创声音只用于无素材的 audio 层');
    const key=JSON.stringify(sound);
    if(!cache.has(key)){
      if(cache.size>=32||duration>=120)throw Error('每次最多 32 个原创声音和 120 秒素材');
      const bytes=Buffer.from(synth(sound));
      duration+=bytes.readUInt32LE(40)/96000;
      if(duration>120)throw Error('原创声音总长超过 120 秒');
      const name='VB-'+sound.kind+'-'+createHash('sha256').update(bytes).digest('hex').slice(0,24)+'.wav';
      const file={name,path:'Media/'+name,kind:'audio'};
      cache.set(key,file);sounds.set(file.path,bytes);files.push(file);
    }
    const file=cache.get(key);
    if(sound.kind==='music')return {...layer,path:file.path};
    const length=Math.ceil(sounds.get(file.path).readUInt32LE(40)*fps/96000);
    if(!row.anchor)return {...layer,path:file.path,to:row.to??Math.min(seconds*fps,(row.from??0)+length)};
    layer.related=true;
    delete layer.kind;
    return {...layer,component:'AgentSfx',to:row.to??Math.min(seconds*fps,(row.from??0)+length),
      content:{asset:{kind:'audio',default:file.path,options:[{name:file.name,path:file.path}]}}};
  });
  return {program:{...program,objects},config:{...config,files},sounds};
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
