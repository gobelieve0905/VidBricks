// Send real image bytes through the editor and isolated protocol peers.
import './offline-environment.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {history} from '../assistant.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {wave} from '../../scripts/render/pcm.mjs';
import {linkAgent} from '../../src/agent-catalog.mjs';

const root=process.env.VIDBRICKS_HOME,directory=path.join(root,'fixture'),log=path.join(root,'events');
fs.cpSync('starter',directory,{recursive:true,filter:p=>path.basename(p)!=='.vidbricks'});
const media=()=>fs.readdirSync(path.join(directory,'public'),{recursive:true}).sort();
const original=media();
for(const [id,protocol,args] of [['inline','claude',['--capture-input','--capture-only']],['tool','acp',['--read-attachments']]]){
  linkAgent({id,name:id,protocol,command:process.execPath,args:[path.resolve('test/native-client-fixture.mjs'),protocol,log,...args]});
}
const entries=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[];
const editor=await startEditor({directory,hotfixes:{current:()=>undefined}});
try{
  await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1440,height:900}}},async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    const snap=async name=>{
      if(process.env.VB_SCREENSHOTS)await page.screenshot({path:path.join(process.env.VB_SCREENSHOTS,name+'.png')});
    };
    const english=process.env.VB_TEST_LANGUAGE==='en';
    if(english)await page.evaluateOnNewDocument(()=>sessionStorage.setItem('vidbricks.language.editor','en'));
    await page.goto(editor.url);await page.waitForFunction(()=>window.vidbricks);await page.click('#assistant');
    async function choose(id){
      await page.waitForSelector('#agentPicker:enabled option[value="'+id+'"]');
      await page.select('#agentPicker',id);
      await page.waitForFunction(id=>document.querySelector('#agentPicker:enabled')?.value===id&&
        !document.querySelector('#aiModel[aria-busy=true]'),{},id);
    }
    const count=()=>page.$$eval('.chatImages img',rows=>rows.length);
    const fill=text=>page.$eval('#aiPrompt',(n,t)=>{n.value=t;n.dispatchEvent(new Event('input'));},text);
    const done=n=>page.waitForFunction(n=>document.querySelectorAll('.aiLog article').length===n&&
      !document.querySelector('#aiMode').disabled,{},n);
    const attach=(event,types,extra=[])=>page.evaluate(({event,types,extra})=>{
      const node=document.querySelector('#aiPrompt'),transfer=new DataTransfer();
      const urls=types.map((source,i)=>{
        const {type,name='图稿.'+type.split('/')[1],hint=type}=typeof source==='string'?{type:source}:source;
        const canvas=document.createElement('canvas');
        canvas.width=100+i*30;canvas.height=60;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#19364e';ctx.fillRect(0,0,canvas.width,60);
        ctx.fillStyle='#ffdcb0';
        if(type==='image/jpeg')ctx.fillRect(20,12,34,35);
        else{ctx.beginPath();ctx.arc(60,30,18,0,2*Math.PI);ctx.fill();}
        const data=canvas.toDataURL(type).split(',')[1];
        transfer.items.add(new File([Uint8Array.from(atob(data),s=>s.charCodeAt(0))],name,{type:hint}));
        return data;
      });
      for(const {data,name,type} of extra)transfer.items.add(new File([Uint8Array.from(atob(data),s=>s.charCodeAt(0))],name,{type}));
      const options={bubbles:true,cancelable:true};
      node.dispatchEvent(event==='paste'?new ClipboardEvent(event,{...options,clipboardData:transfer}):
        new DragEvent(event,{...options,dataTransfer:transfer}));
      return urls;
    },{event,types,extra});
    try{
      await choose('inline');
      const request='只分析两张封面的标题留白，别改项目。';
      await fill(request);
      const pasted=await attach('paste',[
        {type:'image/png',name:'圆.jpg',hint:'image/jpeg'},{type:'image/jpeg',name:'square',hint:'image/jpg'}
      ]);
      assert.equal(await count(),2);
      await page.waitForFunction(()=>[...document.querySelectorAll('.chatImages img')].every(img=>img.naturalWidth));
      assert.equal(await page.$$eval('.chatImages img',images=>images.every(img=>img.src.startsWith('blob:'))),true);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),request);
      await snap('chat-images');
      const size=()=>page.$eval('#aiPrompt',n=>n.offsetHeight);
      const short=await size();
      await fill([request,'Keep the grid.','只分析第二张的标题间距。','主标题','副标题','署名'].join('\n'));
      assert(await size()>short);
      assert.equal(await count(),2);
      await snap('chat-images-long');
      await fill(request);
      assert.equal(await size(),short);
      await page.focus('.chatImages button');await page.keyboard.press('Enter');
      await page.waitForSelector('#chatImagePreview[open] #chatImportImage:enabled');
      const width=()=>page.$eval('#chatImagePreview img',img=>img.getBoundingClientRect().width);
      assert.equal(await width(),100);
      await page.keyboard.press('=');
      assert(await width()>100);
      await page.keyboard.press('0');
      assert.equal(await width(),100);
      await page.click('#chatImagePreview img',{count:2});
      assert(await width()>100);
      await page.keyboard.press('ArrowRight');
      await page.waitForSelector('#chatImportImage:enabled');
      assert.equal(await width(),130);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#chatImagePreview',{hidden:true});
      assert.ok(await page.$eval('.chatImages button',n=>n===document.activeElement));
      const order=()=>page.$$eval('.chatImages img',list=>list.map(img=>img.alt));
      const scene=()=>page.evaluate(()=>({selection:window.vidbricks.selection(),playback:window.vidbricks.playback()}));
      const initial=await scene();
      const positions=()=>page.$$eval('.chatImages select',list=>list.map(s=>s.value));
      const shift=async key=>{
        await page.keyboard.down('Shift');await page.keyboard.press(key);await page.keyboard.up('Shift');
      };
      await shift('ArrowLeft');
      assert.deepEqual(await order(),['圆.jpg','square']);
      await shift('ArrowRight');
      assert.deepEqual(await order(),['square','圆.jpg']);
      assert.deepEqual(await positions(),['1','2']);
      assert.equal(await page.evaluate(()=>document.activeElement.querySelector('img')?.alt),'圆.jpg');
      await page.focus('.chatImages select');await page.select('.chatImages select','2');
      assert.deepEqual(await order(),['圆.jpg','square']);
      const points=await page.$$eval('.chatImages img',images=>images.map(img=>{
        const rect=img.getBoundingClientRect();
        return {x:rect.x+rect.width*.6,y:rect.y+rect.height*.45};
      }));
      await page.evaluate(()=>document.addEventListener('dragstart',e=>{
        document.querySelector('.chatImages').dataset.types=[...e.dataTransfer.types].join(',');
      },{once:true}));
      const drag=async target=>{
        await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();
        await page.mouse.move(target.x,target.y,{steps:10});await page.mouse.up();
      };
      await drag({x:points[0].x-125,y:points[0].y-100});
      assert.deepEqual(await order(),['圆.jpg','square']);
      assert.equal(await page.$eval('.chatImages',n=>n.dataset.types),'application/x-vidbricks-image-order');
      await drag(points[1]);
      assert.deepEqual(await order(),['square','圆.jpg']);
      assert.deepEqual(await positions(),['1','2']);
      assert.equal(await page.$('#chatImagePreview[open]'),null);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),request);
      assert.deepEqual(await scene(),initial);
      await page.keyboard.press('Space');
      await page.waitForSelector('#chatImagePreview[open] #chatImportImage:enabled');
      assert.equal(await width(),100);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#chatImagePreview',{hidden:true});
      assert.deepEqual(await scene(),initial);
      await snap('chat-image-order');
      await page.click('#aiRequest');await done(1);
      const first=entries().find(r=>r.method==='user').params.message.content;
      assert.deepEqual(first.slice(1).map(b=>b.source.data),pasted.toReversed());
      assert.deepEqual(first.slice(1).map(b=>b.source.media_type),['image/jpeg','image/png']);
      assert.ok(first[0].text.startsWith(request));
      assert.ok(!first[0].text.includes(pasted[0]));
      assert.equal(await count(),0);
      assert.deepEqual(media(),original);
      assert.ok(!JSON.stringify(history(directory)).includes(pasted[0]));
      await page.click('#aiNewChat');await choose('tool');
      await page.click('#hits [data-hit="scene:title"]:not(.outline)');
      const selected=await scene();
      const dropped=await attach('drop',['image/png',{type:'image/webp',name:'展板.WEBP',hint:'application/octet-stream'},'image/jpeg']);
      assert.equal(await count(),3);
      await page.click('.chatImages [data-remove-image]');
      assert.equal(await count(),2);
      await page.focus('.chatImages li:last-child button');
      await shift('ArrowLeft');
      assert.deepEqual(await scene(),selected);
      await page.click('#aiMore');await page.click('#aiAttachFrame');
      await page.click('.aiChips [data-inline-image]');
      const title='调整展览标题的边距，保留当前时长。';
      await fill(title);await page.click('#aiRequest');await done(1);
      assert.equal(entries().filter(r=>r.method==='session/prompt').length,0);
      assert.equal(await count(),2);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),title);
      await page.click('.aiChips [data-inline-image]');await page.click('#aiRequest');await done(2);
      const raw=entries().find(r=>r.originals).originals;
      assert.equal(raw.length,3);
      assert.deepEqual(raw.slice(0,2),[dropped[2],dropped[1]]);
      assert.ok(raw[2].startsWith('iVBOR'));
      const text=entries().find(r=>r.method==='session/prompt').params.prompt[0].text;
      assert.ok(text.startsWith(title));
      const context=JSON.parse(text.split('\n').find(line=>line.startsWith('{"schema":"vidbricks.reference.'))).context;
      assert.deepEqual(context.selection,['scene:title']);
      assert.deepEqual(context.attachments.map(item=>item.kind),['image','image','frame']);
      assert.deepEqual(context.required,[]);
      assert.deepEqual(media(),original);
      await page.click('#aiNewChat');await choose('inline');
      const file=path.join(root,'封面.png');
      fs.writeFileSync(file,Buffer.from(pasted[0],'base64'));
      await page.click('#aiMore');
      const [chooser]=await Promise.all([page.waitForFileChooser(),page.click('#aiAttachImage')]);
      await chooser.accept([file]);
      await page.waitForSelector('.chatImages img');
      fs.writeFileSync(file,'changed after attach');
      await page.focus('#aiPrompt');await page.keyboard.press('Enter');await done(1);
      assert.equal(entries().filter(r=>r.method==='user').length,2);
      assert.equal(entries().filter(r=>r.method==='user').at(-1).params.message.content[1].source.data,pasted[0]);
      assert.equal(history(directory).at(-1).prompt,'');
      await page.waitForFunction(title=>document.querySelector('#aiSession')?.textContent===title&&
        [...document.querySelectorAll('.chatRow span')].some(n=>n.textContent===title),{},english?'Image message':'图片消息');
      assert.deepEqual(media(),original);
      // No automatic import, even if a file happens to have an image suffix.
      fs.writeFileSync(file,'invalid');
      await (await page.$('#chatImageFiles')).uploadFile(file);
      await page.waitForSelector('.chatImages .invalid');
      await page.click('.chatImages .invalid button');
      await page.waitForSelector('#chatImagePreview .warning:not(:empty)');
      assert.equal(await page.$('#chatImagePreview .imageZoom button:enabled'),null);
      assert.equal(await page.$('#chatImportImage:enabled'),null);
      await page.keyboard.press('Escape');await page.waitForSelector('#chatImagePreview',{hidden:true});
      await fill('只查看图表，不改配色');await page.click('#aiRequest');
      await page.waitForFunction(message=>document.querySelector('#aiSheet footer .warning')?.textContent.includes(message),
        {},english?'Cannot read image':'图片无法读取');
      assert.equal(entries().filter(r=>r.method==='user').length,2);
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'只查看图表，不改配色');
      await page.click('.chatImages [data-remove-image]');
      await fill('');
      const session=await page.$eval('#aiSession',n=>n.value);
      const [retained]=await attach('paste',[{type:'image/png',name:'clipboard',hint:'image/x-png'}],[
        {name:'partial.gif',type:'image/gif',data:Buffer.from('GIF89a').toString('base64')}
      ]);
      await page.waitForSelector('.chatImages .invalid');
      assert.equal(await count(),1);
      await page.click('.chatImages .invalid [data-remove-image]');
      await page.click('#aiNewChat');
      assert.equal(await count(),0);
      const savedChat='.chatRow[data-session="'+session+'"]';
      await page.waitForSelector(savedChat,{visible:true});
      const indent='  \n    ',pending=await page.$eval('#aiSession',n=>n.value);
      assert.ok(pending&&pending!==session);
      await fill(indent);
      await page.$eval('#aiPrompt',n=>n.setSelectionRange(2,5,'backward'));
      await page.click(savedChat);
      await page.waitForSelector('.chatImages img');
      await page.click('#aiSheet .close');await page.click('#assistant');
      const pendingChat='.chatRow[data-session="'+pending+'"]';
      await page.waitForSelector(pendingChat,{visible:true});
      await page.click(pendingChat);
      assert.equal(await count(),0);
      assert.deepEqual(await page.$eval('#aiPrompt',n=>[n.value,n.selectionStart,n.selectionEnd,n.selectionDirection]),
        [indent,2,5,'backward']);
      await fill('');
      const whole='.aiChips [data-whole-scope]';
      await page.evaluate(()=>document.querySelector('#agent-layers').shadowRoot.querySelector('[data-id="scene:title"] .name').click());
      await page.click(whole);
      assert.equal(await page.$eval(whole,n=>n.ariaPressed),'true');
      await page.waitForSelector(savedChat,{visible:true});
      await page.click(savedChat);
      await page.waitForSelector('.chatImages img');
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),'');
      assert.equal(await page.$(whole+'[aria-pressed=true]'),null);
      await page.click('#aiSheet .close');await page.click('#assistant');
      await page.waitForSelector(pendingChat,{visible:true});await page.click(pendingChat);
      assert.equal(await page.$eval(whole,n=>n.ariaPressed),'true');
      assert.equal(await count(),0);
      await page.click(whole);
      await page.waitForSelector(savedChat,{visible:true});await page.click(savedChat);
      await page.waitForSelector('.chatImages img');
      await page.click('.chatImages button');
      await page.waitForSelector('#chatImportImage:enabled');
      await page.click('#chatImportImage');
      await page.waitForFunction(()=>document.querySelector('#aiPrompt').value.includes('@【')&&!document.querySelector('.chatImages img'));
      const imported=media().find(p=>p.endsWith('.png')&&!original.includes(p));
      assert.equal(path.basename(imported),'clipboard.png');
      assert.equal(fs.readFileSync(path.join(directory,'public',imported)).toString('base64'),retained);
      const sound=wave(new Float32Array(9600)).toString('base64');
      await attach('drop',[{type:'image/jpeg',name:'photo.JFIF',hint:''}],[
        {data:sound,name:'录音.wav',type:'application/octet-stream'}
      ]);
      await page.waitForFunction(()=>document.querySelector('#aiPrompt').value.includes('录音.wav'));
      assert.equal(await count(),1);
      assert.deepEqual(media().filter(file=>!original.includes(file)&&file!==imported&&path.extname(file)),[path.join('Media','录音.wav')]);
      assert.equal(fs.readFileSync(path.join(directory,'public','Media','录音.wav')).toString('base64'),sound);
      // Small panes, repeated filenames and engines without state-preserving moves.
      await page.setViewport({width:640,height:480});
      await attach('paste',Array(11).fill('image/png'));
      assert.equal(await page.$$eval('.chatImages option',nodes=>nodes.length),12);
      await page.$eval('.chatImages',list=>Object.defineProperty(list,'moveBefore',{value:undefined}));
      await page.focus('.chatImages select');
      await page.select('.chatImages select','12');
      assert.equal((await order()).at(-1),'photo.JFIF');
      assert.deepEqual(await positions(),Array.from({length:12},(_,i)=>String(i+1)));
      assert(await page.$eval('.chatImages li:last-child',item=>{
        const r=item.getBoundingClientRect(),list=item.parentElement.getBoundingClientRect();
        return item.querySelector('select')===document.activeElement&&r.left>=list.left&&r.right<=list.right;
      }));
      await snap('chat-image-order-compact');
      // Image decoding and the flex layout may settle on different browser
      // frames, especially on macOS runners after a viewport change. Flush
      // fonts and two frames before checking that the composer is still usable.
      await page.waitForFunction(()=>innerWidth===640&&innerHeight===480);
      await page.evaluate(async()=>{
        await document.fonts?.ready;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      const controls=()=>page.evaluate(()=>{
        const footer=document.querySelector('#aiSheet footer').getBoundingClientRect();
        const clipped=['#aiPrompt','#aiMore','#aiRequest'].filter(selector=>{
          const node=document.querySelector(selector),r=node.getBoundingClientRect();
          return r.top<footer.top||r.bottom>footer.bottom||r.left<footer.left||r.right>footer.right||
            !node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
        if(!clipped.length)return [];
        return [...clipped,...['.chatPage','#aiSheet footer','.chatComposer','.chatContext','#aiPrompt','.chatSelectors','.agentConnection'].map(key=>{
          const el=document.querySelector(key),r=el.getBoundingClientRect();
          return [key,r.y,r.height,el.scrollHeight,el.scrollTop,getComputedStyle(el).gridTemplateRows];
        })];
      });
      await page.waitForFunction(()=>{
        const footer=document.querySelector('#aiSheet footer').getBoundingClientRect();
        return ['#aiPrompt','#aiMore','#aiRequest'].every(selector=>{
          const node=document.querySelector(selector),r=node.getBoundingClientRect();
          return r.top>=footer.top&&r.bottom<=footer.bottom&&r.left>=footer.left&&r.right<=footer.right&&
            node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
      },{timeout:12000});
      assert.deepEqual(await controls(),[]);
      const notes=await page.$eval('#aiPrompt',node=>node.value)+'\n'+('调整背景亮度，保留前景层和音视频原件。\n'.repeat(20));
      await fill(notes+'@');await page.focus('#aiPrompt');
      await page.waitForSelector('#aiMentions [aria-selected=true]',{visible:true});
      await page.keyboard.press('ArrowDown');
      assert(await page.$eval('#aiMentions [aria-selected=true]',n=>{
        const r=n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      assert.deepEqual(await controls(),[]);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#aiMentions',{hidden:true});
      await fill(notes+'@');
      await page.waitForSelector('#aiMentions [aria-selected=true]',{visible:true});
      await page.keyboard.press('ArrowLeft');
      await page.waitForSelector('#aiMentions',{hidden:true});
      assert.equal(await page.$eval('#aiPrompt',n=>n.value),notes+'@');
      assert.equal(await count(),12);
      await fill(notes);
      await page.click('#aiSheet .agentConnection summary');
      await page.waitForSelector('#aiSheet .agentConnection[open]');
      assert.deepEqual(await controls(),[]);
      await page.focus('#agentPicker');
      assert(await page.$eval('#agentPicker',node=>{
        const r=node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      await page.click('#aiSheet .agentConnection summary');
      assert.deepEqual(await controls(),[]);
      await page.focus('#aiSheet [data-media-purpose]');
      assert.deepEqual(await controls(),[]);
      assert.equal(await page.$eval('#aiPrompt',node=>node.value),notes);
      await snap('chat-long-compact');
      assert.equal(entries().filter(r=>r.method==='user').length,2);
      await page.click('#aiNewChat');await choose('inline');
      const [instruction]=await attach('paste',['image/jpeg']);
      await fill('undo');
      await page.focus('#aiMore');await page.keyboard.press('Space');
      assert.equal(await page.evaluate(()=>document.activeElement?.id),'aiAttachImage');
      await snap('chat-local-actions');
      assert.deepEqual(await controls(),[]);
      await page.focus('#aiLocalHistory');await page.keyboard.press('Space');
      await page.waitForSelector('#historyDialog[open]');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#historyDialog',{hidden:true});
      assert.equal(entries().filter(r=>r.method==='user').length,2);
      assert.equal(await page.$eval('#aiPrompt',node=>node.value),'undo');
      assert.equal(await count(),1);
      await page.click('#aiRequest');await done(1);
      const final=entries().filter(r=>r.method==='user');
      assert.equal(final.length,3);
      assert(final[2].params.message.content[0].text.startsWith('undo'));
      assert.equal(final[2].params.message.content[1].source.data,instruction);
      // Reusing text must not overwrite an unrelated draft or restore old photos.
      const draft='  继续做下一张\n把窗外换成清晨  ';
      await fill(draft);await attach('paste',['image/png']);
      const selection=()=>page.$eval('#aiPrompt',n=>[n.value,n.selectionStart,n.selectionEnd,n.selectionDirection]);
      await page.$eval('#aiPrompt',n=>n.setSelectionRange(2,7,'backward'));
      const previous='.aiLog article > button:first-of-type';
      await page.click(previous);
      assert.deepEqual(await selection(),[draft,2,7,'backward']);
      await page.waitForSelector('#aiDraftReuse[open]');
      await snap('chat-reuse');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#aiDraftReuse',{hidden:true});
      assert.deepEqual(await selection(),[draft,2,7,'backward']);
      await page.click(previous);await page.click('#aiDraftReuse .append');
      await page.waitForFunction(text=>document.querySelector('#aiPrompt').value===text,{},draft+'\nundo');
      assert.equal(await count(),1);
      assert.equal(entries().filter(r=>r.method==='user').length,3);
      assert.deepEqual(errors,[]);
      console.log('PASS · chat image paste, drop, reorder, preview, file picker, original bytes, frame, retry and task CLI');
    }catch(error){
      await snap('chat-images-failed');
      console.error(errors,await page.$eval('#aiSheet',n=>n.innerText.slice(-450)));
      throw error;
    }
  });
}finally{await editor.close();}
