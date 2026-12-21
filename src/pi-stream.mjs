import {projectBytes} from './project-size.mjs';

// Pi sends tool results separately, then repeats them in turn_end and agent_end.
// Read through these summaries without retaining or parsing their image bytes.
// Framing is independent of how the OS splits or coalesces UTF-8 chunks.
export function piLines(receive,fail,limit=8*projectBytes,ended){
  let pieces=[],size=0,skip=false,head='',stopped=false;
  return chunk=>{
    for(let start=0;start<chunk.length&&!stopped;){
      const end=chunk.indexOf('\n',start);
      const slice=chunk.slice(start,end<0?chunk.length:end);
      if(!skip){
        if(head.length<256){
          head+=slice.slice(0,256-head.length);
          skip=/^\s*\{\s*"type"\s*:\s*"(?:turn_end|agent_end)"/.test(head);
        }
        if(!skip){
          size+=Buffer.byteLength(slice);
          if(size>limit){
            stopped=true;
            fail(Error('Pi 单条事件过大，请检查工具分块传输（'+(head.match(/"type"\s*:\s*"([a-z_]+)"/)?.[1]??'unknown')+'）'));
            return;
          }
          pieces.push(slice);
        }
      }
      if(end<0)return;
      if(skip&&head.includes('"agent_end"'))ended?.();
      const line=skip?null:pieces.join('');
      pieces=[];size=0;head='';skip=false;start=end+1;
      if(!line)continue;
      let event;
      try{event=JSON.parse(line);}catch{continue;} // unrelated diagnostics
      if(event&&typeof event==='object')receive(event);
    }
  };
}
