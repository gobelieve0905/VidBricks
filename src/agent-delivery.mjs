import {assertCapabilityRequirements,capabilityFingerprint,taskQueueUnavailable} from './agent-capabilities.mjs';

// Validate the transport envelope, not the subject, dimensions or aesthetics.
// Never silently drop a required attachment or substitute a generated image.
export function imageBlock(block){
  return typeof block?.mimeType==='string'&&/^image\/[a-z\d.+-]+$/i.test(block.mimeType)&&
    typeof block.data==='string'&&block.data.length>=2&&block.data.length%4!==1&&
    (!block.data.endsWith('=')||block.data.length%4===0)&&
    /^[a-z\d+/]+={0,2}$/i.test(block.data);
}

// One record per attempted request. A write is not a receipt and a receipt
// says nothing about which frames a model actually inspected.
export function promptDelivery(report){
  let status='not_sent',attachments,receipt=false,prepared=false,metadata;
  const snapshot=()=>({status,receipt,...attachments&&{attachments}});
  function publish(next){
    status=next;
    report?.({phase:'promptDelivery',delivery:snapshot()});
  }
  function prepare(input,profile,{handoff=false}={}){
    const images=input.images??[];
    const valid=images.filter(imageBlock);
    const required=input.capabilityRequirements;
    assertCapabilityRequirements(profile,required);
    if(required?.imageInput===true&&valid.length!==images.length)
      throw Error('图片附件编码或类型无效，未发送任务。请重新附加原图。');
    if(images.length){
      const channel=profile.taskChannel;
      const hasRequest=input.draftTicket&&profile.tools.includes('request');
      const original=!hasRequest||!valid.length?'unavailable':
        channel?.stdioReady||channel?.cliWritable||input.taskTransports?.size?'available':
        taskQueueUnavailable(profile)?'unavailable':'unverified';
      const canAttach=profile.imageInput===true||(profile.imageInput===null&&input.imageTransport===true);
      const inline=canAttach&&!handoff?valid.length:0;
      attachments={total:images.length,inline,invalid:images.length-valid.length,original,
        imageInput:profile.imageInput,handoff:handoff?valid.length:0};
      input.images=inline||handoff?valid:[];
      if(inline<images.length&&!handoff){
        const route=original==='available'?'本轮 request 工具可取回原附件。':
          original==='unverified'?'本轮提供 request 工具取回原附件，通道可达性待确认。':'当前任务通道无法取回原附件。';
        const reason=profile.imageInput===null?'图片输入能力未确认。':profile.imageInput===false?'当前连接不支持随正文附图。':'';
        input.prompt+='\n\n【VidBricks 附件】'+inline+'/'+images.length+' 张图片内联。'+reason+
          (attachments.invalid?attachments.invalid+' 张附件编码或类型无效。':'')+route;
      }
    }
    prepared=true;
  }
  function sent(){
    if(status!=='not_sent')return;
    if(!prepared)throw Error('发送前未核对任务能力');
    publish('sent');
    if(metadata)report?.({phase:'promptSent',...metadata});
  }
  function acknowledged(){
    if(status==='sent'&&!receipt){receipt=true;publish('acknowledged');}
  }
  function failed(error){
    publish(status==='not_sent'?'not_sent':receipt?'execution_failed':'receipt_unknown');
    if(error&&typeof error==='object'&&Object.isExtensible(error))error.delivery=snapshot();
  }
  function describe(prompt,layer,instructions=''){
    metadata={layer,bytes:Buffer.byteLength(prompt)+Buffer.byteLength(instructions),
      hash:capabilityFingerprint([instructions,prompt])};
  }
  return {prepare,sent,acknowledged,failed,describe,snapshot};
}
