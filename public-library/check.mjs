import puppeteer from 'puppeteer-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {verify,createHash} from 'node:crypto'
const browser=await puppeteer.launch({executablePath:process.env.HEADLESS_SHELL,headless:'shell'})
try{
 const p=await browser.newPage()
 p.on('pageerror',console.error)
 await p.setViewport({width:1300,height:920})
 await p.goto('https://vidbrickslibrary.gobelievehub.top/',{waitUntil:'domcontentloaded'})
 await p.waitForSelector('article',{timeout:15000})
 if(process.env.SCREENSHOT)await p.screenshot({path:process.env.SCREENSHOT})
 const read=async url=>Buffer.from(await p.evaluate(async url=>Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),url))
 const raw=await read('/library/v1/catalog.json')
 assert(verify(null,raw,fs.readFileSync(new URL('./catalog-public.txt',import.meta.url)),await read('/library/v1/catalog.sig')))
 await Promise.all(JSON.parse(raw).items.map(async item=>{
  for(const file of [item.package,item.preview].filter(Boolean)){
   assert.equal(createHash('sha256').update(await read(file.url)).digest('hex'),file.sha256)
  }
 }))
 assert.equal(await p.$$('.credit').then(a=>a.length),JSON.parse(raw).items.length)
 assert(!await p.$eval('#topics',n=>n.textContent.includes('可商用与再分发')))
 await p.click('#upload')
 await p.waitForSelector('#librarySubmission[open]')
 await p.click('#librarySubmission button[type=button]')
 await p.click('article:nth-child(9) .name')
 await p.waitForSelector('dialog[open] a[href="/animate-MIT.txt"]')
 await p.click('#close')
 await p.hover('.stage')
 assert(await p.evaluate(()=>document.getAnimations().length>0))
 await p.click('[data-kind=audio]')
 await p.evaluate(()=>{window.played=false;const AudioClass=window.Audio;window.Audio=class extends AudioClass{constructor(src){super(src);this.onplaying=()=>window.played=true}}})
 await p.click('article:last-child .stage')
 await p.waitForFunction(()=>window.played,{timeout:30000})
 await p.click('.name')
 await p.waitForSelector('dialog[open]')
 await p.click('#close')
 await p.type('input','金币')
 assert.equal(await p.$$eval('#grid article',a=>a.length),1)
 await p.setViewport({width:375,height:740,isMobile:true})
 await p.reload({waitUntil:'networkidle2'})
 assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
 console.log('verified')
}finally{await browser.close()}
