import {execFileSync} from 'node:child_process'
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024})
const blocked=/(^|\/)(public-library|vidbricks-library-private|vidbricks-library-source|catalog\.pem|reward-fx\.mjs)(\/|$)/i
const denied=path=>blocked.test(path)||/^source-\d{8}-\d{6}-[^/]+\.tar\.gz$/i.test(path.split('/').pop())
const files=process.argv[2] ? git('ls-tree','-rz','--name-only',process.argv[2]) : git('ls-files','--cached','-z')
const bad=files.split('\0').filter(denied)
if(bad.length){
 console.error('禁止在公开仓库中加入组件库私有文件，请移出后重试。',bad.slice(0,10))
 process.exit(1)
}
// An editor change must not silently depend on an excluded local renderer.
const effects='runtime/src/effects.mjs'
if(files.split('\0').includes(effects)&&git('show',(process.argv[2]||'')+':'+effects).includes('reward-fx.mjs')){
 console.error('编辑器引用了未公开的组件库模块，请先解除依赖。')
 process.exit(1)
}
