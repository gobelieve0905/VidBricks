// Original standalone designs. Never send the scoring key, fixture layout or
// repair oracle to a generator. Each family belongs to exactly one partition.
export const families=[
  {split:'dev',id:'observatory',settings:{width:640,height:360,seconds:12,fps:30,count:1},
    brief:'深蓝夜空的天文馆宣传片。白色标题 ORBIT，两颗独立星球沿不同轨迹运动。用明暗对比表现远近，构图自定。全程可见，无音频。',
    criteria:['ORBIT 完整白字','深蓝夜空与远近层次','两颗星球的轨迹不同'],
    layout:['tile','观测窗',20,13,30,20,32,56],siblings:['镜头','票价'],waves:[16,7],
    edit:'请把 tile1 和 tile2 都向右挪十个像素，保持原来的动画。',
    expected:[['tile1','move',[10,0]],['tile2','move',[10,0]]]},
  {split:'validation',id:'kiln',settings:{width:480,height:720,seconds:14,fps:30,count:1},
    brief:'为陶艺节做一段竖版动态海报。上方白色标题 CLAY，下方金黄色文字 OPEN。中间设计一个能看出瓶口、瓶身和瓶底的陶瓶，三部分保持独立可编辑，整体轻轻摆动，画面要有手工感。深色背景，无音频。',
    criteria:['CLAY 与 OPEN 的字色及上下位置','陶瓶轮廓及手工质感','瓶口、瓶身和瓶底独立并同步运动'],
    layout:['bead','陶珠',16,17,27,33,36,78],siblings:['窑火','釉面'],waves:[9,21],
    edit:'把 bead54 往下挪七像素，bead201 的不透明度改成 62%，其余陶珠不动。',
    expected:[['bead54','move',[0,7]],['bead201','layer',{opacity:62}]]},
  {split:'holdout',id:'harbour',settings:{width:800,height:450,seconds:18,fps:24,count:1},
    brief:'横屏原创海港短片，背景从构图上区分天空和水面。左上角用白字写 TIDE。一艘有帆、有船身的小船从左驶到右，同时随浪上下起伏，远处有固定的灯塔。船帆和船身可分别编辑，风格自定，不要声音。',
    criteria:['左上 TIDE 清晰白字、天空和水面分明','远处固定灯塔和可辨识帆船','帆与船身可分改、同向横移并起伏'],
    layout:['flag','海旗',28,10,26,36,41,70],siblings:['桅杆','航线'],waves:[12,24],
    edit:'将 flag106 和 flag107 各向上挪 5 像素，另把 flag110 放大至 125%，不要改动其余图层。',
    expected:[['flag106','move',[0,-5]],['flag107','move',[0,-5]],['flag110','scale',125]]}
];

export function editProject(p){
  const [prefix,name,cols,rows,sx,sy,x,y]=p.layout;
  const objects=Array.from({length:rows*cols},(_,i)=>{
    const col=i%cols,line=Math.floor(i/cols);
    const pivot=p.id==='observatory'?[x+sx*col,y+sy*line]:
      p.id==='kiln'?[x+sx*col+line%2*10,y+sy*line]:
        [x+sx*col,y+sy*line+Math.round(9*Math.sin(col*.4))];
    return {kind:p.id==='harbour'?'rectangle':'ellipse',id:prefix+i,name,pivot,size:[14,14],
      props:{tint:['#4673bf','#db8153','#148276'][i%3]},motion:{y:(2+i%4)+'*sin(2*pi*t)',steps:4}};
  });
  return {...p,objects};
}

export function waveProject(p){
  return {...p,brief:'两枚标记分别在左右两边上下往复运动。',objects:p.waves.map((n,i)=>({
    kind:i?'rectangle':'ellipse',id:'sign'+i,size:[72,72],pivot:[Math.round(p.settings.width*(i?0.7:0.3)),p.settings.height/2],
    props:{tint:i?'#457dc9':'#fb6170'},motion:{y:'30*sin(2*pi*'+n+'*t)',steps:n*8}
  }))};
}
