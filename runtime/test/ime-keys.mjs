import assert from 'node:assert/strict';

// Some IMEs report compositionend before the final keydown. Cover that
// ordering as well as browsers that keep isComposing set through keydown.
export async function checkImeKeys(page,selector,keys=['Enter']){
  const result=await page.$eval(selector,(field,keys)=>{
    const before=field.value,disabled=field.disabled,root=field.getRootNode(),focused=root.activeElement===field;
    for(const key of keys){
      for(const state of [{isComposing:true},{isComposing:false,keyCode:229}]){
        const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,composed:true,...state});
        if(!field.dispatchEvent(event))return [key,state,'consumed'];
        if(!field.isConnected||field.value!==before||field.disabled!==disabled)return [key,state,'changed'];
        if(focused&&root.activeElement!==field)return [key,state,'blurred'];
      }
    }
    return null;
  },keys);
  assert.equal(result,null,'IME key on '+selector+' '+JSON.stringify(result));
}
