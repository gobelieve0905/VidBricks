// Separate reference designs. Each coordinate function has a numeric oracle
// independent of the formula evaluator. The test runner injects errors later.
export const designs=[
  {id:'keys',split:'dev',brief:'钢琴白键依次起伏，保持琴体和顶部铭牌独立可编辑。',seconds:9,count:12,
    group:'piano',parts:[[320,72,572,72],[320,72,124,32]],kind:'rectangle',size:[39,150],
    xy:i=>[78+i*44,197],pivot:['78+i*44',197],axis:'y',wave:[10,3,0.7]},
  {id:'buoys',split:'dev',brief:'竖版港湾，航标沿斜线排列并随浪横向摆动。塔身和灯室分开绘制。',seconds:21,width:360,height:640,count:8,
    group:'tower',parts:[[72,138,48,150],[72,52,66,22]],kind:'ellipse',size:[24,24],
    xy:i=>[102+i*26,266+i*41],pivot:['102+i*26','266+i*41'],axis:'x',wave:[8,6,0.4]},
  {id:'loom',split:'validation',brief:'织机横梁与梭子同组，下面两排线段交替上下运动。',seconds:24,fps:24,count:18,
    group:'beam',parts:[[320,46,560,30],[220,74,54,20]],kind:'rectangle',size:[12,72],
    xy:i=>[72+i%9*61,156+Math.floor(i/9)*120],pivot:['72+i%9*61','156+floor(i/9)*120'],axis:'y',wave:[17,9,3.14]},
  {id:'radar',split:'validation',brief:'方形雷达面板，右侧的信号点沿圆弧轻微摆动，左侧面板有两个读数条。',seconds:42,width:540,height:540,count:11,
    group:'meter',parts:[[92,212,112,20],[68,260,64,20]],kind:'ellipse',size:[20,20],
    xy:i=>[Math.round(270+190*Math.cos(i*.24-1.2)),Math.round(270+190*Math.sin(i*.24-1.2))],
    pivot:['round(270+190*cos(i*.24-1.2))','round(270+190*sin(i*.24-1.2))'],axis:'x',wave:[8,7,-0.6]},
  {id:'lanterns',split:'holdout',brief:'灯笼纵向错位悬挂，沿水平方向缓慢摇摆。保留独立屋檐和横梁。',seconds:55,width:480,height:800,count:14,
    group:'roof',parts:[[240,42,450,28],[240,76,380,22]],kind:'ellipse',size:[66,76],
    xy:i=>[124+i%2*220,146+Math.floor(i/2)*98],pivot:['124+i%2*220','146+floor(i/2)*98'],axis:'x',wave:[20,12,0.75]},
  {id:'ridge',split:'holdout',brief:'山巅营地的旗杆和旗面保持关联，山谷下方的光带沿折线分布并错峰浮动。',seconds:60,fps:30,count:21,
    group:'camp',parts:[[300,70,6,108],[338,38,70,42]],kind:'rectangle',size:[20,50],
    xy:i=>[40+i*28,166+Math.abs(i-10)*11],pivot:['40+i*28','166+abs(i-10)*11'],axis:'y',wave:[12,15,-0.25]}
];

export function seriesCase(p){
  const {id,brief,width=640,height=360,fps=30,seconds,group,count,axis,wave}=p;
  const [amp,cycles,stride]=wave;
  const fixed=[{id:group,kind:'group',pivot:[width/2,height/2]},
    ...p.parts.map(([x,y,w,h],i)=>({id:group+i,parentId:group,kind:'rectangle',pivot:[x,y],size:[w,h],
      props:{tint:i?'#facc75':'#3e6474'}}))];
  const base={kind:p.kind,size:p.size,props:{tint:'#54cabb'}};
  const objects=[...fixed,...Array.from({length:count},(_,i)=>({...base,id:'item'+i,pivot:p.xy(i),
    motion:{[axis]:amp+'*sin(2*pi*'+cycles+'*t+'+i+'*('+stride+'))',steps:Math.max(32,cycles*8)}}))];
  const compact={objects:[...fixed,{...base,id:'item{i}',repeat:count,pivot:p.pivot,motion:{[axis]:wave}}]};
  return {id,brief,split:p.split,objects,compact,settings:{width,height,fps,seconds}};
}
