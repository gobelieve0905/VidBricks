import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';

const run=(command,args)=>execFileSync(command,args,{encoding:'utf8'}).trim();
const packageJson=JSON.parse(fs.readFileSync('package.json','utf8'));
const candidate='v'+packageJson.version;
const sha=run('git',['rev-parse','HEAD']);
if(process.env.GITHUB_SHA)assert.equal(sha,process.env.GITHUB_SHA,'检出提交与候选 SHA 不一致');
if(process.env.CANDIDATE_TAG)assert.equal(process.env.CANDIDATE_TAG,candidate,'候选版本与 package.json 不一致');
if(['candidate','replay'].includes(process.env.ACCEPTANCE_MODE??''))
  assert(fs.statSync('docs/releases/'+candidate+'.md',{throwIfNoEntry:false})?.isFile(),candidate+' 缺少发布说明');
if(process.env.CI==='true')
  assert.equal(run('git',['status','--porcelain']),'','预检工作区存在未追踪或未提交改动');
run('git',['diff','--check']);
console.log(JSON.stringify({sha,candidate,mode:process.env.ACCEPTANCE_MODE??'preview'}));
