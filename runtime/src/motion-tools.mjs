// Pure, index-addressed functions. A seek does not advance a random stream.
function numbers(args,count){
  if(args.length!==count||!args.every(Number.isFinite))throw Error('运动函数需要 '+count+' 个有限数值');
}
function grid(i,columns){
  if(!Number.isSafeInteger(i)||i<0||!Number.isSafeInteger(columns)||columns<1)throw Error('布局需要非负序号和正整数列数');
}
export const motionTools={
  gridX(i,cols,x,step){numbers([...arguments],4);grid(i,cols);return x+(i%cols)*step;},
  gridY(i,cols,y,step){numbers([...arguments],4);grid(i,cols);return y+Math.floor(i/cols)*step;},
  lerp(a,b,t){numbers([...arguments],3);return a+(b-a)*t;},
  distance(x,y,u,v){numbers([...arguments],4);return Math.hypot(x-u,y-v);},
  touches(x,y,r,u,v,s){
    numbers([...arguments],6);
    if(r<0||s<0)throw Error('碰撞半径不能为负数');
    return Number(Math.hypot(x-u,y-v)<=r+s);
  },
  seeded(seed,index){
    numbers([...arguments],2);
    if(![seed,index].every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))throw Error('随机种子和序号需要 32 位非负整数');
    let x=(seed+Math.imul(index+1,0x9e3779b9))|0;
    x=Math.imul(x^(x>>>16),0x7feb352d);
    x=Math.imul(x^(x>>>15),0x846ca68b);
    return ((x^(x>>>16))>>>0)/4294967296;
  }
};
