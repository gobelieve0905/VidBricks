import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import {once} from 'node:events';
import path from 'node:path';

export const digest=file=>'sha256:'+createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function checkVersions(previous,next){
  const parse=tag=>{
    assert.match(tag,/^v\d+\.\d+\.\d+$/);
    return tag.slice(1).split('.').map(Number);
  };
  const before=parse(previous),after=parse(next);
  const first=after.findIndex((part,i)=>part!==before[i]);
  assert(first>=0&&after[first]>before[first],
    '正式版本必须高于上一稳定版');
}

// Keep the original URL checks, checksum, download stream and installer handoff.
// Only transport endpoints in the temporary build of the previous tag change.
export function redirect(source,win,origin){
  const routes=[
    ['https://api.github.com/repositories/1498777289/releases/latest',origin+'/latest'],
    win?['http.GetAsync(asset.browser_download_url,','http.GetAsync("'+origin+'/package",']:
      ['meter.download(from:asset.browser_download_url)','meter.download(from:URL(string:"'+origin+'/package")!)']
  ];
  for(const [before,after] of routes){
    assert.equal(source.split(before).length,2,'旧版更新入口变化，请复核 '+before);
    source=source.replace(before,after);
  }
  return source;
}

export async function serveCandidate(file,tag,repository){
  const name=path.basename(file),size=fs.statSync(file).size;
  const base='https://github.com/'+repository+'/releases';
  const release={tag_name:tag,html_url:base+'/tag/'+tag,assets:[
    {name,size,digest:digest(file),browser_download_url:base+'/download/'+tag+'/'+name}
  ]};
  const requests=[];
  const server=http.createServer((req,res)=>{
    if(req.method==='GET'&&req.url==='/latest'){
      requests.push('latest');
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify(release));
    }else if(req.method==='GET'&&req.url==='/package'){
      requests.push('package');
      res.writeHead(200,{'Content-Length':size,'Content-Type':'application/octet-stream'});
      fs.createReadStream(file).on('error',err=>res.destroy(err)).pipe(res);
    }else res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {origin:'http://127.0.0.1:'+server.address().port,requests,close:()=>server.close()};
}

export function verifyDraft(release,tag,folder){
  assert.equal(release.tag_name,tag);
  assert.equal(release.draft,true);
  const names=fs.readdirSync(folder).sort();
  assert.deepEqual(release.assets.map(a=>a.name).sort(),names);
  for(const asset of release.assets){
    const file=path.join(folder,asset.name);
    assert.equal(asset.state,'uploaded');
    assert.equal(asset.size,fs.statSync(file).size);
    assert.equal(asset.digest,digest(file),asset.name);
  }
}
