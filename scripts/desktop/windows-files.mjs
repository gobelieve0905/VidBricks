import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// A recursive wildcard can omit hidden paths, including .agents, .bin and
// .mcp.json. List each input explicitly and keep empty directories too.
export function installerFiles(app,output) {
  const files=[],empty=[],known=new Set();
  function visit(dir,relative='') {
    const entries=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1);
    if(!entries.length)empty.push('Name: "{app}'+relative+'"');
    for(const entry of entries) {
      const name=relative+'\\'+entry.name;
      assert(!/[\x00-\x1f"{}<>:|?*\\\/]|[ .]$/.test(entry.name),'不支持的安装文件名 '+name);
      assert(!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(entry.name),'Windows 保留文件名 '+name);
      assert(!known.has(name.toLowerCase()),'Windows 文件名冲突 '+name);
      known.add(name.toLowerCase());
      if(entry.isDirectory())visit(path.join(dir,entry.name),name);
      else {
        assert(entry.isFile(),'安装包拒绝链接和特殊文件 '+name);
        files.push('Source: "{#SOURCE}'+name+'"; DestDir: "{app}'+relative+'"; Flags: ignoreversion');
      }
    }
  }
  visit(app);
  assert(files.length>0);
  const body=[...files,'','[Dirs]',...empty,''].join('\r\n');
  fs.writeFileSync(output,'\uFEFF'+body,{flag:'wx'});
  console.log(files.length,'Windows installation files,',empty.length,'empty directories');
}

if(import.meta.main)installerFiles(path.resolve(process.argv[2]),path.resolve(process.argv[3]));
