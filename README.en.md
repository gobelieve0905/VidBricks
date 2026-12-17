<p align="center">
  <img src="assets/remotion-studio-agent-icon.svg" alt="VidBricks app icon" width="160" height="160">
</p>

<h1 align="center">VidBricks</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<p align="center"><strong>Select objects on the canvas, adjust animations on the timeline, and export your video.</strong></p>

<p align="center">VidBricks is a video editor for <a href="https://www.remotion.dev/">Remotion</a> projects. Edit React components visually or use AI to generate and refine them.</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gobelieve0905/remotion-studio-agent?display_name=tag&label=release"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gobelieve0905/remotion-studio-agent?style=flat"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/actions/workflows/release.yml"><img alt="Release build" src="https://img.shields.io/github/actions/workflow/status/gobelieve0905/remotion-studio-agent/release.yml?label=Release%20build"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="macOS Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-111827"></a>
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-0078D4"></a>
</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest"><strong>Download VidBricks</strong></a> ·
  <a href="https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip"><strong>Download the standalone Skill</strong></a> ·
  <a href="STUDIO-EDITING-V1.md">Editing protocol</a> ·
  <a href="CHATGPT.md">AI integration</a>
</p>

## Edit video in Studio

Create or open a project and select **精修与对话** (Edit and chat). You can edit, preview, save, and export without an AI account.

| Task | What you can do |
|---|---|
| Edit the canvas | Select an object on the canvas or in the layer tree. Change text, colors, assets, position, and scale. |
| Organize layers | Reorder layers, move them between groups, hide or lock them, or isolate one layer. |
| Reuse components | Change a shared default across scenes or override a property on just one instance. |
| Animate objects | Drag a clip’s edges to change its in and out points. Adjust position and opacity keyframes and easing curves. |
| Sync sound | Bind a sound effect to an action so it follows timing changes while the music stays in place. |
| Save and export | Undo and redo draft changes. After saving, preview and export use the same edits. |

Each project defines which objects and properties are editable. New projects use the starter template. Existing projects can implement the [layer API](LAYERS-V1.md).

## Create a project or refine a selection with AI

Use the [standalone Skill](#standalone-video-production-skill) or [CLI](#generate-a-project-from-a-prompt) to describe the visuals, duration, and objects you want to edit separately. The resulting Remotion project contains React components you can continue editing in Studio.

For an existing project, configure Pi under **插件与工具** (Plugins and tools). Use **对话** (Chat) for changes across scenes. For a local edit, select a layer, move the playhead, and enter a request under **AI 精修要求** (AI edit instructions). For example, if three chapters share a title component, select the second title and ask:

> Change this title to “The Far Side of the Moon”. At frame 48, move it 12 pixels to the right. Keep the other keyframes and the titles in the other two chapters unchanged.

Preview the proposal and check which instances it affects. Accept it into the draft, make any manual adjustments, and save in Studio. See the [editing protocol](STUDIO-EDITING-V1.md).

## Downloads and installation

The [latest release](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest) includes installers, release notes, and checksums. VidBricks was previously called Remotion Studio Agent. Package names, installation paths, commands, and plugin IDs retain the original name for compatibility.

| Download | Requirements | Installation |
|---|---|---|
| [macOS DMG](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Remotion-Studio-Agent-0.4.2-mac-arm64.dmg) | macOS 13+, Apple silicon | Drag the app to Applications. The app is ad hoc signed. If macOS blocks the first launch, review the prompt under System Settings → Privacy & Security. |
| [macOS ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Remotion-Studio-Agent-0.4.2-mac-arm64.zip) | macOS 13+, Apple silicon | Extract and open `Remotion Studio Agent.app`. |
| [Windows installer](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Studio-0.4.2-win-x64-Setup.exe) | Windows 10/11 x64 | Run the installer to create Start menu and desktop shortcuts. Run a newer installer to update in place. |
| [Windows portable ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/Studio-0.4.2-win-x64-Portable.zip) | Windows 10/11 x64 | Extract the entire archive and launch `Studio.exe` or `Studio.cmd`. |
| [Video production Skill](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip) | Agent Skills client | Import the entire `skills/remotion-studio-refinement/` directory, including assets and references. |
| [SKILL.md](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.md) | Client with project context | Add the file using your client’s Skill installation process. |
| [SHA-256 checksums](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/SHA256SUMS.txt) | All packages | Match the filename and verify the checksum. |
| [npm CLI package](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-agent-0.4.2.tgz) | Node.js 22.19+ | Install globally or add it to a Remotion project. |

Automatic updates are off by default. Enable **自动更新** on the home screen to check for stable releases, verify package checksums, and install updates when no project is running. To update manually, replace the app in Applications on macOS or run the Windows installer. Both preserve settings and project folders.

## Quick start

### Desktop

Select **English** or **简体中文** at the top of the project library. The app remembers your choice for new Studio windows. To switch just the current tab, open **Edit & chat** (精修与对话) and use the language menu beside the tabs. Save edits and clear unsent input before confirming the reload.

1. Select **新建工程** (New project) or **打开工程** (Open project).
2. Open **精修与对话**, select a title, edit its text, and drag the clip edges to adjust its duration.
3. Preview and save. Run the project’s export command. In a standard starter project, run `npm run render` from the project root.

Preview and export require a compatible browser. The first render may download one. Select **右侧栏** (Right sidebar) in the panel header to move the panel to the left or float it.

### Generate a project from a prompt

The standalone Skill lets your current AI client work directly with the template. The CLI generation command requires Node.js 22.19+, npm, Pi, and a configured model. Run the following from the folder containing the downloaded CLI package. Stop the Studio server before running the final command, or run it in a second terminal.

```sh
npm install -g ./remotion-studio-agent-0.4.2.tgz
remotion-studio-agent setup
remotion-studio-agent generate ./my-video \
  --prompt "Create a five-second café opening video. Make the title, background, and props independently editable."

cd my-video
npm run check
npm run studio
npm run render
```

From a source checkout, you can specify the level of detail by scene or object. This example groups the second scene’s background and decorations while keeping individual parts of the cup editable.

```sh
node bin.mjs generate ./coffee \
  --prompt "Make a five-second café video. Show the café name in Scene 1 and a steaming cup in Scene 2." \
  --layer-level L1 --layer-override "Scene 2=L0" --layer-override "Scene 2/Cup=L3"
```

Repeat `--layer-override` once per scope, using `/` for nested paths. Flags take precedence over instructions for the same scope in `--prompt` or `--brief`. The CLI validates the options and passes them to the model. Use `check --layers` to validate the structure and inspect the actual layers in Studio.

To start from the template without AI, run:

```sh
remotion-studio-agent init ./my-video
cd my-video
npm install
npm run studio
```

### Open an existing Remotion project

From the project root, substitute the actual package path and entry point.

```sh
npm install -D /path/to/remotion-studio-agent-0.4.2.tgz
npx remotion-studio-agent studio src/index.ts
```

For layer editing, declare `layerVersion: 1`, a valid `layerEntry`, and stable layer IDs. Preview and render must use the same `layerFrame` result. See the [layer API](LAYERS-V1.md) and [Skill examples](skills/remotion-studio-refinement/SKILL.md).

### Export a composition

With the CLI installed, replace `Intro` with a composition ID from your project. Each invocation exports one video.

```sh
remotion-studio-agent render --composition Intro Intro.mp4
```

## Codex plugin

Install VidBricks and make Node.js 22.19+ available to Codex. The plugin includes an editing Skill and local MCP configuration. It works with open projects without Pi.

- **GitHub marketplace** — Add `gobelieve0905/remotion-studio-agent` as a marketplace source in Codex and install VidBricks.
- **Local marketplace** — Download `remotion-studio-agent-codex.zip` from [Releases](https://github.com/gobelieve0905/remotion-studio-agent/releases) or export it from **插件与工具**. Extract it to a permanent folder, including hidden files. Add that folder as a local marketplace and install the plugin.

See the [installation and verification guide](plugins/remotion-studio-agent/README.md). For MCP alone, copy the Codex MCP configuration from Studio to use the bundled Node runtime.

1. Call `studio_projects` and choose the project and active window with the user.
2. Read the frame, selection, draft revision, and layer state with `studio_layers`.
3. Preview the edit with `studio_preview` and explain its scope.
4. After confirmation, call `studio_apply`. Undo, redo, or save in Studio.

The CLI, MCP server, Pi extension, Node plugin, and external clients share layer operations and conflict checks. A cloud ChatGPT session cannot directly access a local stdio process. See [AI and MCP integration](CHATGPT.md).

## Standalone video production Skill

Import the [full ZIP](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.zip) with its template, lockfile, and local plugin package in `assets/project/`. Rendering requires Node.js, npm, and project dependencies. The [single-file version](https://github.com/gobelieve0905/remotion-studio-agent/releases/latest/download/remotion-studio-refinement-skill-v0.4.2.md) is intended for environments with an existing project or CLI.

Describe which parts should move independently or specify a layer level. Levels control editability, with the same visual quality requirements throughout.

| Level | Editable parts |
|---|---|
| L0 | The scene as a whole, plus explicitly requested objects |
| L1 (default) | Background, subject, key text, and separate audio tracks |
| L2 | Individual objects, text blocks, effect groups, and entrance and exit timing |
| L3 | Nested parts with independent transforms, replacement, timing, and duplication |

The most specific setting wins. Unspecified objects inherit their parent’s level. Lowering a level does not automatically merge existing layers. Preserve layer IDs and saved edits when revising a project.

Keep action sounds separate from music. A bound click follows its button when moved on the timeline. Copy the full animation to include its sound, or adjust volume and delay in the audio panel. See [sound bindings](LAYERS-V1.md#操作与-ui-音效).

The starter’s `src/Stage.jsx` handles selection, transforms, drafts, and export. Most creative changes belong in the project manifest and `src/art.jsx`. To package the [Skill source](skills/remotion-studio-refinement/), run [`node scripts/package-skill.mjs`](scripts/package-skill.mjs).

## Clip duration and animation

In new projects created from source, select **自适应停留** (Adaptive hold) for titles or banners. Extending the out point from frame 62 to 177 moves an 11-frame exit from frame 51 to 166. A sound bound to the start of the exit follows it. Music stays independent. See [animation and sound sync](LAYERS-V1.md#动画与音效同步).

Older projects retain their playback behavior. If Studio reports a backend version mismatch, save your edits and follow the prompt to stop the old backend before reopening. To migrate, run the updated CLI in the old project root. Choose a new destination outside the original project.

```sh
remotion-studio-agent check --layers
remotion-studio-agent migrate-animation ../video-upgraded
cd ../video-upgraded
npm run check -- --edits
```

Migration copies the project, bundles the runtime, installs dependencies, and checks the copy. It skips hidden files, dependencies, and common build folders. Replace symlinks with real files first. The copy uses source trimming by default. For fixed-length animations, add `--stretch LAYER_ID` or select proportional speed scaling in the copy. Components that read global frames need to use layer time. Migration leaves custom components, mixes, and saved edits unchanged.

For trusted starter projects, `npm run check -- --frames` runs project code and renders sample frames in a headless browser. For custom entry points, use `--edits` and sample frames separately. Generation checks layers declared continuously visible and allows one model correction and recheck if a sample is fully transparent.

## Documentation

The following guides are in Simplified Chinese.

| Guide | Topics |
|---|---|
| [Editing protocol](STUDIO-EDITING-V1.md) | AI edits, keyframes, shared properties, previews |
| [Layer API](LAYERS-V1.md) | Manifest, instances, hierarchy, rendering |
| [Content API](CONTENT-V1.md) | Text, colors, assets |
| [Position API](POSITION-V1.md) | Custom object positioning |
| [Transform API](TRANSFORM-V2.md) | Groups, children, proportional scaling |
| [Timing API](TIMING-V1.md) | Events and audiovisual synchronization |
| [Starter](starter/README.md) | Runnable layered project |
| [Production Skill](skills/remotion-studio-refinement/SKILL.md) | Generating and checking projects |
| [Client configuration](CHATGPT.md) | External AI, Pi, CLI, MCP |

## Development

Use Node.js 22.19+ and npm.

```sh
npm ci
npm test
npm pack
```

On macOS, `macos/package-release.sh` builds the DMG and portable ZIP. Both platforms use the same [icon source](assets/remotion-studio-agent-icon.svg). On Windows x64, run `windows/build.ps1`. GitHub Actions builds both platforms for release tags and generates SHA-256 checksums.

Windows CI covers the project library, project operations, browser input, packages, and shortcuts. Display scaling and system drag and drop require device testing. macOS packages are ad hoc signed and unnotarized. This repository declares no OSI-approved license. Public access does not grant redistribution rights.

## Contributing and support

- [Contribution guide](CONTRIBUTING.md)
- [Report a bug](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=feature_request.yml)
- [Other feedback](https://github.com/gobelieve0905/remotion-studio-agent/issues/new?template=other.yml)
- [Security policy](.github/SECURITY.md) · [Report a vulnerability privately](https://github.com/gobelieve0905/remotion-studio-agent/security/advisories/new)

## Privacy

VidBricks does not read cookies, sessions, or login credentials from other clients or proxy model requests. AI features use the account and model configured in the corresponding client. Projects, drafts, and local sessions stay in your chosen directory or the local app data folder. Keep credentials, private projects, QA data, and local builds out of the repository.
