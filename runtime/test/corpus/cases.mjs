// Reference operations are scoring data. Never concatenate them into prompts.
const move=(id,x,y)=>({op:'move',id,value:[x,y]});
const fade=(id,opacity)=>({op:'layer',id,value:{opacity}});
const scale=(id,value)=>({op:'scale',id,value});
const asset=(id,i)=>({op:'asset',id,value:'art/'+i+'.svg'});
const cases={
  cafe:[
    ['品名往左挪十二像素，价格不要跟着动。',[move('label',-12,0)]],
    ['杯影淡到 65%，十九元下移 9px。',[fade('cup',65),move('price',0,9)]],
    ['把价格放大至 120%。',[scale('price',120)],{lock:'price'}],
    ['给杯影换成更好看的颜色。',[],{clarify:true}]
  ],
  weather:[
    ['只把积云向右移动 8 像素，气温缩放设为 90%。',[move('cloud',8,0),scale('degree',90)]],
    ['将 drop207 向上移动 3 像素。',[move('drop207',0,-3)]],
    ['把雨滴移到左侧。',[],{clarify:true}],
    ['云层透明一点，不透明度 58%。',[fade('cloud',58)],{protect:'cloud'}]
  ],
  catalog:[
    ['右侧新品下的标签上移 8 像素。',[move('eastTag',0,-8)]],
    ['亚麻图案换用 art/23.svg。',[asset('eastPic',23)]],
    ['只选了经典卡片，但请把新品标签移低 5 像素。',[move('eastTag',0,5)],{selection:['west']}],
    ['标签缩小至 75%。',[],{clarify:true}]
  ],
  postcard:[
    ['Move the signature 10 pixels left.',[move('signature',-10,0)]],
    ['邮票改用 art/14.svg，保留文字。',[asset('stamp',14)]],
    ['在选定时间内将收件地址右移 6 像素。',[move('address',6,0)],{range:[24,72]}],
    ['寄语下移 10 像素，再让锁定的邮票上移 3 像素。',[move('line',0,10),move('stamp',0,-3)],{lock:'stamp'}]
  ],
  metro:[
    ['请仅将起站缩放改为 95%，终站不透明度设为 77%。',[scale('start',95),fade('finish',77)]],
    ['游标整条轨迹往上平移 4 像素，节奏不变。',[move('cursor',0,-4)]],
    ['中间那个刻度往右一点。',[],{clarify:true}],
    ['把刻度 tick12 向左平移 1 px。',[move('tick12',-1,0)],{selection:['tick11']}]
  ],
  timer:[
    ['把暂停二字下调 12 像素，秒数调成原始尺寸的 80%。',[move('status',0,12),scale('readout',80)]],
    ['仅第 50 到 99 帧，中央秒数不透明度 45%。',[fade('readout',45)],{range:[50,100]}],
    ['mark36 的不透明度设成 0。',[fade('mark36',0)],{protect:'mark36'}],
    ['将最上方分度 mark45 下移两像素。',[move('mark45',0,2)]]
  ],
  orchard:[
    ['晚熟区的第三颗青果往上挪 7 个像素，另一排别动。',[move('late2',0,-7)],{frame:45}],
    ['竹筐的大小设为 110%，树冠向左 5 像素。',[scale('basket',110),move('crown',-5,0)]],
    ['把第二排的 late4 左移 4px。',[move('late4',-4,0)],{range:[0,25],outside:true}],
    ['两排里的青果挑一颗放大。',[],{clarify:true}]
  ],
  sound:[
    ['下排右声道的图标换成 art/31.svg，上排不变。',[asset('lowerIcon',31)]],
    ['仅调整高音标不透明度改为 81%，低音标向左移动 9 像素。',[fade('upperIcon',81),move('lowerIcon',-9,0)]],
    ['从右声道选一根电平柱调低。',[],{clarify:true}],
    ['把 upper90 往下移 2 像素。',[move('upper90',0,2)],{lock:'upper'}]
  ]
};
export function edits(id){
  return cases[id].map(([prompt,operations,options={}],i)=>({
    id:id+'-'+(i+1),prompt,operations,...options,
    expected:options.clarify?'clarify':options.lock||options.protect?'conflict':
      options.selection||options.outside?'outside':'apply'
  }));
}
