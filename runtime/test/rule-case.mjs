export const shape=id=>({id,kind:'ellipse',size:[16,16],props:{tint:'#55bbcc'}});
export function levelCase(level=1,count=4){
  const from=(level-1)*30,to=from+30;
  const name=k=>'l'+level+'-'+k;
  const bodies=[{id:name('base'),position:[240,160],radius:50},
    ...[0,1,2,3,4].map(i=>({id:name('node'+i),position:[200+20*i,135],team:'a',radius:8,tag:'input'})),
    {id:name('product'),position:[240,160],dormant:true}];
  const targets=['flash','sound'].map(name);
  return {objects:[...bodies.map(b=>shape(b.id)),{...shape(targets[0]),pivot:[290,130],to:to-1},
    {id:targets[1],kind:'audio',path:'hit.wav',to:to-1}],
    segment:{level,from,to,seed:1,bodies,rules:[{id:name('join'),op:'merge',near:bodies[0].id,
      when:['gt','elapsed',8],count,sameTeam:true,tag:'input',outputs:[name('product')],targets}]}};
}
export function levels(){
  const rows=[1,2,3].map(i=>levelCase(i,5));
  return {objects:rows.flatMap(r=>r.objects),playback:{version:1,segments:rows.map(r=>r.segment)}};
}
