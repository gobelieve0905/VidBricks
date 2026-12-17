type Input = {text:string, color:string, props:{radius:number}, time:number};
export function Ribbon({text,color,props,time}:Input) {
  return <div style={{display:'grid',placeItems:'center',width:'100%',height:'100%',
    borderRadius:props.radius,background:color,color:'#ffffff',font:'bold 22px system-ui',
    transform:'rotate('+Math.sin(time/30)*2+'deg)'}}>{text}</div>;
}
