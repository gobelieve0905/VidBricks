// Original fixtures. Each project belongs to exactly one split.
const shape=(id,name,x,y,kind='rectangle',size=[88,42])=>({id,name,kind,pivot:[x,y],size});
const group=(id,name)=>({id,name,kind:'group'});
const many=(n,make)=>Array.from({length:n},(_,i)=>make(i));
const text=(id,name,x,y)=>({...shape(id,name,x,y,'text',[130,38]),text:name,fontSize:22});
const media=(id,name,x,y,count)=>({...shape(id,name,x,y,'image',[96,96]),paths:many(count,i=>'art/'+i+'.svg')});

export const projects=[
  {id:'cafe',split:'dev',brief:'制作横版咖啡价签，杯影在左，品名和价格分别可改。',
    objects:[shape('cup','杯影',150,180,'ellipse',[144,144]),text('label','冷萃',410,130),text('price','十九元',410,230)]},
  {id:'weather',split:'dev',brief:'制作雨天预报，云和温度读数分层，雨点向下运动。',
    objects:[shape('cloud','积云',240,64,'ellipse'),text('degree','气温',480,64),group('rain','阵雨'),
      ...many(288,i=>({...shape('drop'+i,'雨滴',30+i%32*18,112+Math.floor(i/32)*21,'ellipse',[4,9]),parentId:'rain',motion:{y:'28*t'}}))]},
  {id:'catalog',split:'dev',brief:'做两组可替换图案的商品陈列，左右卡片各有独立的标签。',
    objects:['west','east'].flatMap((id,i)=>[group(id,i?'新品':'经典'),
      {...media(id+'Pic',i?'亚麻':'棉布',160+320*i,140,24),parentId:id},
      {...text(id+'Tag','标签',160+320*i,260),parentId:id}])},
  {id:'postcard',split:'dev',settings:{width:360,height:640,fps:24,seconds:5},brief:'竖屏明信片，邮票在右上，分开排印地址、寄语和署名。',
    objects:[media('stamp','邮票',276,80,15),text('address','收件地址',150,220),text('line','旅途愉快',180,340),text('signature','署名',245,510)]},
  {id:'metro',split:'validation',brief:'绘制地铁线路，分开绘制起终点和沿线刻度，游标沿线路移动。',
    objects:[shape('start','起站',60,180,'ellipse',[40,40]),shape('finish','终站',580,180,'ellipse',[40,40]),
      {...shape('cursor','游标',60,125,'ellipse',[18,18]),keys:many(30,i=>({f:i*3,x:17*i}))},
      ...many(255,i=>shape('tick'+i,'刻度',66+2*i,180,'rectangle',[1,i%10?5:18]))]},
  {id:'timer',split:'validation',settings:{width:480,height:480,fps:25,seconds:6},brief:'方形计时盘，刻度围成一圈，中心秒数和底部状态独立可改。',
    objects:[text('readout','秒数',240,240),text('status','暂停',240,334),
      ...many(60,i=>shape('mark'+i,'分度',Math.round(240+180*Math.cos(i*Math.PI/30)),Math.round(240+180*Math.sin(i*Math.PI/30)),'ellipse',[8,8]))]},
  {id:'orchard',split:'holdout',brief:'制作果园采摘示意，树冠、果筐和果实可分开调整，两排果实先后出现。',
    objects:[shape('basket','竹筐',515,285),shape('crown','树冠',255,156,'ellipse',[350,240]),
      ...['early','late'].flatMap((id,r)=>[group(id,r?'晚熟区':'早熟区'),...many(6,i=>({
        ...shape(id+i,'青果',138+i*45,120+r*64,'ellipse',[26,26]),parentId:id,from:r*30}))])]},
  {id:'sound',split:'holdout',settings:{fps:60,seconds:8},brief:'制作双声道电平动画，两个声道标志可以替换，每一列上下独立运动。',
    objects:['upper','lower'].flatMap((id,r)=>[group(id,r?'右声道':'左声道'),
      {...media(id+'Icon',r?'低音标':'高音标',76,90+r*175,32),parentId:id},
      ...many(160,i=>({...shape(id+i,'电平柱',144+i*3,90+r*175,'rectangle',[2,20+i%7*7]),
        parentId:id,motion:{y:(i%5+1)+'*t'}}))])}
];

export function filesFor(project){
  return [...new Set(project.objects.flatMap(o=>o.paths??[]))].map(path=>({path,kind:'image',name:path.split('/').at(-1)}));
}
