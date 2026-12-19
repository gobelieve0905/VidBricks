// Independent production briefs and hand-authored reference timelines.
// No v1 layouts, historical prompts or provider responses are reused.
const rect=(id,x,y,w,h,tint)=>({id,kind:'rectangle',pivot:[x,y],size:[w,h],props:{tint,radius:0}});
const title=(id,text,x,y)=>({id,kind:'text',text,pivot:[x,y],size:[220,48],fontSize:26,color:'#ffffff'});
const art=(id,x,y)=>({id,kind:'image',paths:Array.from({length:20},(_,i)=>'art/'+i+'.svg'),pivot:[x,y],size:[120,120]});
const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
export const generationV2=[
  {id:'ferry',split:'dev',brief:'横版渡轮航线。蓝色水面上方是港口名，下方白色船体从左驶向右。',
    settings:{seconds:12},objects:[rect('sea',320,180,640,360,'#163254'),title('port','港湾',150,64),
      {...rect('boat',95,218,90,28,'#ffffff'),motion:{x:'450*t'}}]},
  {id:'exhibit',split:'dev',brief:'竖版展签，顶部展品图可换，下方展览名称逐渐显现，底部标明楼层。',
    settings:{width:360,height:640,seconds:18,fps:24},objects:[rect('wall',180,320,360,640,'#273122'),art('work',180,150),
      {...title('exhibit','山川素描',180,350),motion:{opacity:'40+60*t'}},title('floor','二楼',180,536)]},
  {id:'relay',split:'validation',brief:'三段接力赛，跑道始终可见，三个不同颜色的接力棒按时间先后穿过。',
    settings:{seconds:30},objects:[rect('lane',320,180,640,76,'#312436'),...series(3,i=>({
      ...rect('runner'+i,52,180,48,20,['#ffee77','#44eebb','#ff5599'][i]),from:i*300,to:(i+1)*300,motion:{x:'535*t'}}))]},
  {id:'eclipse',split:'validation',brief:'方形日食演示。月影从左向右掠过太阳，说明文字固定在底部。',
    settings:{width:480,height:480,seconds:60,fps:25},objects:[rect('night',240,240,480,480,'#141526'),
      {...rect('sun',240,215,126,126,'#ffab47'),kind:'ellipse',props:{radius:50,tint:'#ffab47'}},
      {id:'moon',kind:'ellipse',pivot:[76,215],size:[126,126],props:{tint:'#141526'},motion:{x:'328*t'}},title('caption','日食',240,415)]},
  {id:'books',split:'holdout',brief:'书架陈列动画，五本书从高到低排列，最右侧书脊向上滑出，书架下方显示馆藏编号。',
    settings:{seconds:16},objects:[rect('board',320,260,540,12,'#b08060'),title('shelf','A-36',320,308),
      ...series(5,i=>({...rect('book'+i,132+i*94,154+i*10,64,200-20*i,i%2?'#ee7799':'#22bbb9'),...(i===4?{motion:{y:'-70*t'}}:{})}))]},
  {id:'archive',split:'holdout',brief:'制作一分钟竖版档案片头，三幅可替换插图按顺序亮相，页码随插图切换，侧边进度标记匀速下移。',
    settings:{width:360,height:640,seconds:60,fps:30},objects:[rect('paper',180,320,360,640,'#292035'),
      ...series(3,i=>[art('photo'+i,180,240),title('page'+i,'卷 '+(i+1),180,420)].map(o=>({...o,from:i*600,to:(i+1)*600}))).flat(),
      {...rect('indicator',24,30,8,28,'#ffffff'),motion:{y:'580*t'}}]}
];
