import type {ReactNode} from 'react';

type Label = {label:string, editable:boolean};
type Property = Label & (
  | {type:'string'|'color', default:string, options?:readonly string[]}
  | {type:'number', default:number, range?:readonly [number,number], options?:readonly number[]}
  | {type:'boolean', default:boolean}
);
type Slots = {text?:Label & {type:'text'}, color?:Label & {type:'color'},
  asset?:Label & {type:'image'|'audio'|'video'}};
type Data = {props:Record<string,Property>, content:Slots};
type Types = {number:number, boolean:boolean, string:string, color:string};
type Motion = Readonly<Record<'localFrame'|'duration'|'progress'|'remaining'|'enterProgress'|
  'exitProgress'|'scale'|'opacity',number>>;
type Input<D extends Data> = Readonly<{
  props:{readonly [K in keyof D['props']]:Types[D['props'][K]['type']]},
  width:number, height:number, time:number, motion?:Motion,
  event?:Readonly<{id:string,frame:number}>,
  anchor?:Readonly<{id:string,time:number}>
} & { [K in keyof D['content']]:string }>;

type Presentation = Readonly<{
  frame:number, fps:number, mode:'preview'|'export'|'check',
  assetUrl?:string, fontFamily?:string, crop?:Crop,
  waitUntil:(name:string, task:Promise<unknown>)=>void,
}>;

export type Cue = Readonly<{asset:string, start:number, end:number, trimBefore:number, volume:number, loop?:boolean}>;
type AudioClock = Readonly<{from:number, offset:number, cutIn:number, cutOut:number, alpha:number}>;

// Infer each implementation's inputs from its runtime declaration. A sound describes
// a half-open playback interval, leaving playback and mixing to the host.
export function visual<const D extends Data>(name:string, version:number, data:D,
    render:(input:Input<D> & Presentation)=>ReactNode) {
  return {name,version,...data,render};
}

export function sound<const D extends Data & {content:{asset:{type:'audio'}}}>(
    name:string, version:number, data:D, cue:(input:Input<D> & {clock:AudioClock})=>Cue|null) {
  return {name,version,...data,cue};
}

type Crop = {fit:'cover'|'contain',x:number,y:number,zoom:number};
export function cropStyle(crop?:Crop) {
  const point=(crop?.x??50)+'% '+(crop?.y??50)+'%';
  return {width:'100%',height:'100%',objectFit:crop?.fit??'cover',objectPosition:point,
    transform:crop?.zoom&&crop.zoom!==100?'scale('+crop.zoom/100+')':undefined,transformOrigin:point} as const;
}
