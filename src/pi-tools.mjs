import {Type} from 'typebox';
import {listSource, sourceText, readJson, saveJson} from './files.mjs';

// Pi loads only this explicit extension. All writes are proposals reviewed in Studio.
export default function register(pi) {
  const root = process.cwd();
  const file = process.env.REMOTION_AGENT_CANDIDATE;
  if (!file) return;
  const baseline = new Map();
  const result = text => ({content: [{type: 'text', text}], details: {}});
  pi.registerTool({
    name: 'project_list', label: 'List project files', description: 'List text sources in a project directory.',
    parameters: Type.Object({directory: Type.Optional(Type.String())}),
    execute: async (_, {directory}) => result(listSource(root, directory)),
  });
  pi.registerTool({
    name: 'project_read', label: 'Read project file', description: 'Read a source file, including edits staged for this request.',
    parameters: Type.Object({path: Type.String()}),
    execute: async (_, {path}) => {
      const staged = readJson(file).find(change => change.name === path);
      if (staged) return result(staged.after);
      const current = sourceText(root, path);
      baseline.set(path, current);
      return result(current ?? 'File does not exist.');
    },
  });
  pi.registerTool({
    name: 'project_replace', label: 'Propose source change',
    description: 'Replace one exact, unique piece of text. Use empty before only to create a new source file in an existing directory. Changes require user review.',
    parameters: Type.Object({path: Type.String(), before: Type.String(), after: Type.String()}),
    execute: async (_, {path, before, after}) => {
      const changes = readJson(file);
      const staged = changes.find(change => change.name === path);
      const original = staged ? staged.before : sourceText(root, path);
      if (!staged && baseline.has(path) && baseline.get(path) !== original) {
        throw Error('The project file changed after it was read. Read the updated file before proposing an edit.');
      }
      const active = staged ? staged.after : original;
      if (changes.length >= 16 && !staged) throw Error('Proposal already contains 16 files.');
      let next;
      if (active === null && before === '') next = after;
      else {
        const offset = active?.indexOf(before) ?? -1;
        if (!before || offset === -1 || active.indexOf(before, offset + 1) !== -1) throw Error('Read the file and supply a unique exact match.');
        next = active.slice(0, offset) + after + active.slice(offset + before.length);
      }
      if (Buffer.byteLength(next) > 256_000 || next.includes('\0')) throw Error('Text file exceeds the supported size.');
      const rest = changes.filter(change => change.name !== path);
      if (original !== next) rest.push({name: path, before: original, after: next});
      saveJson(file, rest);
      return result(`Staged ${path}. The live project is unchanged until the user applies the proposal.`);
    },
  });
}
