// Sealed supplementary holdout. No training or tuning on this case.
export const extra={
  id:'pulse',split:'supplement',settings:{width:720,height:720,fps:30,seconds:10,count:1},
  brief:'原创方形音乐节片头。午夜蓝底，正中清楚显示白色大字 BEAT，字下方三条独立青色竖条用不同节奏上下跳动。自由设计留白和视觉节奏，全部用可编辑的内置图形和文字，不加音频。',
  criteria:['午夜蓝底和居中白字 BEAT','下方三条独立青色竖条','竖条跳动有节奏差异'],
  edit:'把 bass 向左移动 9 像素，lead 缩放设为 110%，保持 beat 不变。',
  expected:[['bass','move',[-9,0]],['lead','scale',110]],
  objects:[{id:'beat',name:'节拍',kind:'text',text:'节拍',size:[155,66],pivot:[360,108]},
    ...['bass','pad','lead'].map((id,i)=>({id,name:['贝斯','铺底','主奏'][i],kind:'ellipse',
      size:[82,82],pivot:[160+i*200,430],motion:{x:'10*cos(2*pi*t)',steps:36}}))]
};
