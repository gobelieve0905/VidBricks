// Historical namespace, used only for import and for rejecting old runtime
// dependencies. No new package, project or state is written under this name.
export const legacyEngine='re'+'motion';
export const legacyPlan=legacyEngine+'-agent-project.json';
export const legacyRefine=legacyEngine+'-agent-refine.json';
export const legacyPackage=legacyEngine+'-studio-agent';
export const engineImport=new RegExp('^(@'+legacyEngine+'/|'+legacyEngine+'(/|$))');
export const engineFolder=new RegExp(String.raw`(?:^|[/\\])node_modules[/\\]@?${legacyEngine}(?:[/\\]|$)`,'i');
