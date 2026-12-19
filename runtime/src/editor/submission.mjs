// Shared by the public site and the editor. Selecting a file never sends it.
export function submission(send,selected,english=false){
  const t=(zh,en)=>english?en:zh;
  const node=(tag,text='')=>Object.assign(document.createElement(tag),{textContent:text});
  const dialog=node('dialog'),form=node('form'),fields=node('fieldset');
  dialog.id='librarySubmission';
  const title=node('h2',t('上传组件','Submit a resource'));
  title.id='uploadHeading';dialog.setAttribute('aria-labelledby',title.id);
  const info=node('p',t('支持 .vbcomponent、.vbeffect、.vbpack 和 WAV。单个文件不超过 10 MiB，审核通过后公开。','Upload a .vbcomponent, .vbeffect, .vbpack or WAV file up to 10 MiB. Publication requires review.'));
  const field=(name,label,placeholder,maxLength)=>{
    const row=node('label',label),input=node('input');
    Object.assign(input,{name,placeholder,maxLength,required:true,autocomplete:'off'});
    row.append(input);fields.append(row);return input;
  };
  const file=node('input'),summary=node('p');
  file.type='file';file.accept='.vbcomponent,.vbeffect,.vbpack,.wav';
  file.setAttribute('aria-label',t('选择组件文件','Choose a file'));
  file.required=!selected;
  fields.append(selected?summary:file);
  if(selected?.contents){
    title.textContent=t('分享到公共组件库','Share to public library');
    info.textContent=t('已在本机打包，尚未上传。提交后由管理员审核，通过后才会公开。',
      'Packaged locally. Nothing has been uploaded. Publication requires administrator approval.');
    const {items,media}=selected.contents,details=node('details');
    details.append(node('summary',t('查看包内容','Package contents')+' · '+items.length+t(' 项',' items')+' · '+media.length+t(' 个媒体文件',' media files')));
    const list=node('ul');
    for(const text of [...items,...media])list.append(node('li',text));
    details.append(list);fields.append(details);
  }
  const name=field('title',t('组件名称','Title'),t('在组件库中显示的名称','Display name'),100);
  field('author',t('作者或权利人','Author or rights holder'),t('公开署名','Public credit'),100);
  field('source',t('来源','Source'),t('原始链接，或注明本人原创','Original URL or own work'),500);
  const license=field('license',t('许可（可修改）','License (editable)'),t('选择或填写实际许可','Choose or enter the actual license'),250);
  license.value='MIT';
  licenseOptions(license);
  const confirm=node('input'),rights=node('label',t('我有权提交整个文件及其依赖，并允许按上述许可公开分发。','I can submit this file and all dependencies for distribution under this license.'));
  confirm.type='checkbox';confirm.required=true;
  rights.className='confirmRights';rights.prepend(confirm);fields.append(rights);
  license.oninput=()=>{confirm.checked=false;};
  const result=node('output'),actions=node('div');
  result.setAttribute('aria-live','polite');
  const cancel=node('button',t('取消','Cancel')),submit=node('button',t('提交审核','Submit for review'));
  cancel.type='button';cancel.onclick=()=>dialog.close();submit.className='primary';
  actions.append(cancel,submit);form.append(title,info,fields,result,actions);dialog.append(form);
  function pick(){
    const f=selected||file.files[0];
    confirm.checked=false;
    if(!f)return;
    summary.textContent=f.name+' · '+Math.ceil(f.size/1024)+' KB';
    name.value=f.name.replace(/\.[^.]+$/,'').slice(0,100);
    result.textContent='';
  }
  file.onchange=pick;pick();
  let busy=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy||submit.hidden)return;
    const f=selected||file.files[0],ext=f.name.split('.').pop().toLowerCase();
    if(!/\.(vbcomponent|vbeffect|vbpack|wav)$/i.test(f.name)||!f.size||f.size>10*1024*1024){
      result.textContent=t('请检查文件类型及大小。','Check the file type and size.');return;
    }
    const meta=Object.fromEntries(new FormData(form));
    meta.license=meta.license.trim();
    if(!meta.license){result.textContent=t('请填写实际许可','Enter a license');license.focus();return;}
    busy=fields.disabled=cancel.disabled=submit.disabled=true;
    result.textContent=t('正在提交…','Submitting…');
    try{
      const bytes=selected?await selected.read():await new Promise((ok,fail)=>{
        const reader=new FileReader();
        reader.onload=()=>ok(reader.result.split(',')[1]);
        reader.onerror=()=>fail(reader.error);reader.readAsDataURL(f);
      });
      const receipt=await send({...meta,ext,bytes,confirmed:confirm.checked});
      if(!receipt?.ticket)throw Error(t('未收到回执，请稍后重试','No receipt. Try again later.'));
      fields.hidden=submit.hidden=info.hidden=true;
      title.textContent=t('已提交，等待审核','Submitted for review');
      result.textContent=t('投稿编号 ','Submission ID ')+receipt.ticket;
      cancel.textContent=t('完成','Done');
    }catch(err){result.textContent=err.message||t('上传失败，请重试','Upload failed. Try again.');}
    finally{busy=fields.disabled=cancel.disabled=submit.disabled=false;}
  };
  document.body.append(dialog);dialog.showModal();
}

export function licenseOptions(input){
  const options=document.createElement('datalist');
  options.id='componentLicenses';
  for(const value of ['MIT','CC0-1.0','CC-BY-4.0','CC-BY-SA-4.0','Apache-2.0','BSD-3-Clause']){
    options.append(new Option(value,value));
  }
  input.setAttribute('list',options.id);
  input.after(options);
  input.onfocus=()=>input.select();
}
