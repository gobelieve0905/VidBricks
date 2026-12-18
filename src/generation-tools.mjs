import {inspectAssets} from './asset-analysis.mjs';
import {Type} from 'typebox';
import {workspacePath,createWorkspace} from './project-workspace.mjs';
import {guides,videoGuide} from './video-guide.mjs';
import {checkPositionProject} from './position-check.mjs';

export default function register(pi) {
  const workspace = createWorkspace(process.cwd());
  const result = value => {
    const text=typeof value==='string'?value:JSON.stringify(value);
    const content=Buffer.from(text).subarray(0,51200).toString().split('\n',2000).join('\n');
    const output={content,truncated:content!==text};
    return {content:[{type:'text',text:output.content+(output.truncated?'\nOutput truncated at 50 KiB / 2000 lines. Read a smaller source file.':'')}],details:{}};
  };
  pi.registerTool({name:'video_guide',label:'Read one video contract',description:'Optional reference for advanced edits. The production skill is already in the prompt.',
    parameters:Type.Object({document:Type.Union(Object.keys(guides).filter(name=>name!=='skill').map(name=>Type.Literal(name)))}),
    execute:async(_,{document})=>result(videoGuide(document))});
  pi.registerTool({name:'video_assets',label:'Inspect media',description:'Read local media paths and available metadata including PNG alpha bounds. No raw media bytes are sent.',
    parameters:Type.Object({offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),
    execute:async(_,args)=>result(inspectAssets(process.cwd(),args))});
  pi.registerTool({name:'video_list',label:'List video project',description:'List the project directory. Paths are project-relative.',parameters:Type.Object({directory:Type.Optional(Type.String())}),
    execute:async(_,args)=>result(workspace.list(args.directory??'.'))});
  pi.registerTool({name:'video_read',label:'Read video source',description:'Read a project text source. Output is limited to 50 KiB or 2000 lines; split large scenes into smaller source files.',parameters:Type.Object({path:Type.String()}),
    execute:async(_,args)=>result(workspace.read(args.path)??'File does not exist.')});
  pi.registerTool({name:'video_write',label:'Write video source',description:'Create or update one file in this new video project. Creates parent directories. Write the complete UTF-8 content. No commands are executed.',parameters:Type.Object({path:Type.String(),content:Type.String()}),
    execute:async(_,args)=>{workspacePath(process.cwd(),args.path);workspace.stage(args.path,args.content);return result({written:workspace.apply()});}});
  pi.registerTool({name:'video_check',label:'Check video contracts',description:'Check declared editable objects and timing events against saved refinement values. Runs vidbricks-checks.json when present. Reports source animation timing warnings. Does not render.',parameters:Type.Object({}),
    execute:async()=>{
      const report=checkPositionProject(process.cwd(),{requireLayers:true,acceptance:true});
      const {checkDrawings}=await import('./check-drawings.mjs');
      await checkDrawings(process.cwd());
      return result(report);
    }});
}
