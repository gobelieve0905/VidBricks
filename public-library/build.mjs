import {motions} from './collection/motion.mjs'
import fs from 'node:fs'
import os from 'node:os'
import {sign,createPublicKey} from 'node:crypto'
import {pack,digest,unpack} from '../runtime/src/resource-package.mjs'
import {sampleEffects} from '../runtime/src/effects.mjs'
import {resourceStore,installBundle} from '../runtime/resource-store.mjs'
import {prepare} from '../runtime/host.mjs'
import {resolve} from 'node:path'
process.chdir(import.meta.dirname)
const out=process.argv[2]
if(!out || fs.existsSync(out)) throw Error('指定新的输出目录')
fs.mkdirSync(out)
fs.cpSync('web',out,{recursive:true})
fs.copyFileSync('../runtime/src/editor/submission.mjs',out+'/submission.js')
fs.mkdirSync(out+'/files')
fs.mkdirSync(out+'/library/v1',{recursive:true})
const tmp=fs.mkdtempSync(os.tmpdir()+'/vb-check-')
const items=[]
function asset(bytes,ext){
 const sha256=digest(bytes),url='/files/'+sha256+'.'+ext
 fs.writeFileSync(out+url,bytes)
 return {url,sha256,size:bytes.length}
}
function wave(notes,step){
 const n=Math.round(44100*step*notes.length),b=Buffer.alloc(44+n*2)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
 for(const [offset,value] of [[16,16],[24,44100],[28,88200],[40,n*2]])b.writeUInt32LE(value,offset)
 for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])b.writeUInt16LE(value,offset)
 b.write('data',36)
 for(let i=0;i<n;i++){
  const t=i/44100,j=Math.floor(t/step),u=t/step-j,a=2*Math.PI*notes[j]*u*step
  b.writeInt16LE(Math.round(20480*(Math.sin(a)+.2*Math.sin(2*a))*Math.min(1,u*50)*Math.exp(-5*u)*(1-u)),44+i*2)
 }
 return b
}
try{
 fs.cpSync('../starter',tmp,{recursive:true})
 const state=await prepare({directory:resolve(tmp)})
 async function add(delivery,id,name,tags,item,media,info){
  if(delivery!=='public'||media.some(m=>m.delivery!=='public'))throw Error('禁止公开')
  const bytes=pack({items:[item],media:media.map(({file,bytes})=>({file,bytes:bytes.toString('base64')}))})
  await resourceStore(tmp,state,{action:'inspect',bytes:bytes.toString('base64')})
  await installBundle(tmp,state.job.manifest,unpack(bytes))
  items.push({id,name,tags,delivery,version:'1.0.0',author:'VidBricks',...info,package:asset(bytes,item.effect?'vbeffect':'vbpack')})
 }
 for(const [type,name,tags,duration,strength,cycles] of [
 ['bounce','果冻弹入','入场 · 弹性',.72,1.15,2],['pulse','潮汐呼吸','循环 · 缩放',1.8,1.4,1],
 ['shake','急促震动','强调 · 提示',.52,1.45,4],['glow','流萤光晕','循环 · 发光',1.6,1.8,2]]){
  const effect={type,name,id:'library-'+type,version:'1.0.0',duration,strength,cycles,delay:0,loop:['pulse','glow'].includes(type),color:'#ffad64',count:12,seed:1,squash:.21}
  const frames=Array.from({length:61},(_,i)=>{
   const {transform,filter}=sampleEffects([effect],duration*i/60,80,80)
   return {transform:transform||'none',filter:filter||'none'}
  })
  await add('public',type,name,tags,{name,effect},[],{kind:'motion',duration,frames})
 }
 for(const [id,name,tags,notes,step] of [
 ['click','轻触按键','点击 · 界面',[930,680],.065],['coin','拾取金币','游戏 · 奖励',[988,1318,1976],.117],
 ['rise','星级提升','游戏 · 升级',[523,659,784,1047,1318],.14],['bell','晚风铃声','通知 · 提示',[880,659,784],.29]]){
  const bytes=wave(notes,step),file='Media/'+id+'.wav'
  const peaks=Array.from({length:48},(_,i)=>{
   let peak=0
   for(let j=44+2*Math.floor(i*(bytes.length-44)/96);j<44+(i+1)*(bytes.length-44)/48;j+=2)peak=Math.max(peak,Math.abs(bytes.readInt16LE(j)))
   return peak/24000
  })
  await add('public',id,name,tags,{name,path:file},[{file,bytes,delivery:'public'}],{kind:'audio',duration:notes.length*step,peaks,preview:asset(bytes,'wav')})
 }
 const mit=fs.readFileSync('collection/animate-MIT.txt','utf8')
 fs.writeFileSync(out+'/animate-MIT.txt',mit)
 for(const {id,name,category,duration,keys,source} of motions){
  const credit={author:'Daniel Eden · Animate.css 3.7.2',license:'MIT',sourceFile:source+'.css',
    source:'https://www.npmjs.com/package/animate.css/v/3.7.2'}
  const effect={type:'keys',id,name,version:'1.0.0',duration,keys,delay:0,loop:category==='循环',
    strength:1,color:'#ffad64',count:12,seed:1,squash:0,cycles:1,notice:mit,source:credit.source}
  const frames=Array.from({length:61},(_,i)=>{
   const {transform,opacity}=sampleEffects([effect],duration*(i/60),80,80)
   return {transform,opacity}
  })
  await add('public',id,name,category+' · '+source,{name,effect,credit},[],
    {...credit,category,kind:'motion',duration,frames})
 }
 for(const {id,name,category,pack:collection,sourceFile,sha256} of JSON.parse(fs.readFileSync('collection/audio.json'))){
  const bytes=fs.readFileSync('collection/'+id+'.wav'),file='Media/'+id+'.wav'
  if(digest(bytes)!==sha256)throw Error('音效摘要不匹配 '+id)
  const credit={author:'Kenney',license:'CC0-1.0',sourceFile,source:'https://www.kenney.nl/assets/'+collection}
  const samples=(bytes.length-44)/2
  const peaks=Array.from({length:48},(_,i)=>{
   let peak=0
   for(let j=Math.floor(i*samples/48);j<(i+1)*samples/48;j++)peak=Math.max(peak,Math.abs(bytes.readInt16LE(44+2*j)))
   return Math.min(1,peak/24576)
  })
  await add('public',id,name,category+' · '+(collection==='digital-audio'?'电子':'交互'),
   {name,path:file,credit},[{file,bytes,delivery:'public'}],
   {...credit,category,kind:'audio',duration:samples/44100,peaks,preview:asset(bytes,'wav')})
 }
 if(new Set(items.map(i=>i.id)).size!==items.length)throw Error('重复组件')
 const key=fs.readFileSync(os.homedir()+'/.local/share/vidbricks-library/catalog.pem')
 const body=JSON.stringify({schema:1,revision:Date.now(),items})
 fs.writeFileSync(out+'/library/v1/catalog.json',body)
 fs.writeFileSync(out+'/library/v1/catalog.sig',sign(null,Buffer.from(body),key))
 fs.writeFileSync(out+'/library/v1/catalog.pem',createPublicKey(key).export({format:'pem',type:'spki'}))
 console.log(items.length,'packages imported')
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
