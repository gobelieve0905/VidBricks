<p align="center">
  <img src="assets/vidbricks-icon.svg" alt="VidBricks app icon" width="160" height="160">
</p>

<h1 align="center">VidBricks</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<p align="center"><strong>Create a layered video with AI, then fine-tune it in VidBricks.</strong></p>

<p align="center">The Skill turns your brief and media into an editable project. The desktop app lets you adjust timing, swap assets, and export multiple formats and languages.</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gobelieve0905/VidBricks?display_name=tag&label=release"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/gobelieve0905/VidBricks?style=flat"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/actions/workflows/release.yml"><img alt="Release build" src="https://img.shields.io/github/actions/workflow/status/gobelieve0905/VidBricks/release.yml?label=Release%20build"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="macOS Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-111827"></a>
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-0078D4"></a>
  <a href="#commercial"><img alt="AGPL-3.0 · Commercial licensing" src="https://img.shields.io/badge/AGPL--3.0-Commercial%20License-805AD5"></a>
</p>

<p align="center">
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><strong>Download VidBricks</strong></a> ·
  <a href="https://github.com/gobelieve0905/VidBricks/releases/latest"><strong>Download the standalone Skill</strong></a> ·
  <a href="STUDIO-EDITING-V1.md">Editing protocol</a> ·
  <a href="CHATGPT.md">AI integration</a>
</p>

## What can you make?

| Goal | Where to start | What you get |
|---|---|---|
| Turn a brief into a first cut | [Standalone Skill](#standalone-video-production-skill) in your AI client | A layered project with editable text, objects, and audio. With rendering set up, you can also request an MP4. |
| Refine a shot | Desktop app | Select a title, replace a product image, or adjust keyframes. Preview the result and export a PNG or MP4 without an AI account. |
| Try another direction | In-app AI with Pi and a configured model | Let the agent write components, compare a targeted edit with the original, or rebuild a scene in a copy. |
| Deliver multiple versions | Desktop batch export | Combine two openings, three aspect ratios, and two languages. Preview the 12 combinations and export the ones you need. |

### Try this with the Skill

> Make a 15-second vertical coffee promo (9:16) using my cup photo and logo. Show the price in the last three seconds. Keep the price, logo, and animated steam on separate layers so I can change the steam speed. Deliver the editable project and an MP4.

Open the project in the app to change the price or move the logo. Keep the project and source media alongside the MP4. The video alone won’t let you select the original layers.

## Edit video in VidBricks

Start with a blank canvas or import a VidBricks project made by another AI client and the [production Skill](#standalone-video-production-skill). You can edit, play, save, and export without an AI account.

| Task | How it works |
|---|---|
| Import media | Images, video, and audio go to the library first. Drag media onto the canvas or timeline, add it at the playhead, or replace an existing asset. A finished MP4 comes in as one clip. Keep the layered project to edit individual objects. |
| Add content | Insert text and components. Select an object on the canvas or in the layer tree. Style a text range by size, weight, and color. |
| Organize layers | Reorder, move between groups, hide, lock, or solo a layer. Share component defaults or override a single instance. |
| Animate | Drag a clip or its edges. Edit position, opacity, keyframes, and easing. By default, effects and background music follow their owner. |
| Export | Undo and redo draft changes. Save before exporting a PNG or MP4. Single and batch exports use the saved project. |

### Browse media and components

Click a card to inspect uses. Double-click media or press Space to preview. Use Ctrl or Command to toggle items and Shift for a range. Right-click to organize virtual folders, rename, or favorite items without moving files. Dropping media on a compatible editable layer replaces it. Hold Alt to insert a new layer. Select the original asset to replace its uses within a shot or the current composition.

Open a component to inspect and select its instances. Detach the component browser to keep media visible. Drag a header to float a panel or dock it on either side. Customize the rail from the bottom menu.

Drag media or components into the AI prompt or use **Send to AI**. For specific instances, select them and click **@ AI** above the instance list. See the [resource metadata guide](skills/vidbricks/references/resources.md) for searchable names, previews and fixed drawing dependencies.

- **Create components.** Right-click selected sibling layers or choose **Create**. Duplicate instances and edit shared properties for all or selected instances. Detach an instance to edit it independently.
- **Preview media.** Play audio from the waveform or hover over a video for muted playback. Hover over consecutive numbered images or expand a sequence to pick a frame.
- **Project storage.** Import reuses files of the same format and content in the project's Media folder. Choose **Import separate copies** to keep separate files and metadata. New and migrated desktop projects carry compressed offline CLI dependencies. Desktop editing and export leave them compressed. The first local CLI command verifies and expands them, requiring extra disk space. Existing projects are unchanged.
- **Reuse across projects.** Export a component as `.vbcomponent`, an effect as `.vbeffect`, or a selection as `.vbpack`. Share files from the project's `Exports/` directory. Import into another project and save it. The receiving project keeps independent copies. Legacy resources can still be migrated.
- **Organize with AI.** Select 1–12 media files. Optionally include image thumbnails and video samples. Audio uses amplitude summaries, filenames and layer names. Review each name, folder and tag suggestion before applying. Source filenames stay unchanged.

## Create a project or refine a selection with AI

Open **AI studio** with a configured Pi model, or use a [plugin](#codex-plugin) to work in a specific editor window.

Dock the panel on either side or drag the header to float it. Select layers for local quick edits, or choose **AI ideas** to ask the model about their current properties. Click an idea to append it to your brief. Press Enter to send or Shift + Enter for a new line. Expand the panel from the title bar for a wider workspace. Type `@` and select layers, a shot or media from the library. Combining layer and shot references narrows edits to their intersection.

Switch between **Draft** and **AI preview** on the canvas. Play the proposal, request another change or undo a turn before applying the batch. The last eight turns inform follow-ups. Start a new chat to clear the context. A confirmation appears only for changes that overwrite tracked manual edits. Saved tracking data lives in `.vidbricks/conversation/manual.json` for the matching project revision. Older edits of unknown origin are left unclassified. Select layers and open **AI property locks** in the layer inspector to lock individual properties.

The sidebar groups chats by open project. Search by project or chat title. Use the folder button on narrow panels. Resume a chat in this composition or read another open project’s messages without adding them to the model context. The conversation shows the model, reasoning effort and results. Click a local brief to reuse it. The project stores the last 300 records locally. Follow-ups use up to eight recent successful turns in that chat. Switch chats while the panel is open to keep drafts, running tasks and previews. Use **Continue in project** to open the original project in a new tab. Use **···** to pin, archive, rename or delete a chat. Confirming deletion removes its messages and generation checkpoint. The project, media and recovery snapshots remain available.

Copying a group includes its nested layers and sounds. Cues follow their copied owners.

Reloading the same tab reconnects to active AI tasks while the project service is running. Tasks can expire after three minutes offline. Follow progress in the conversation. Steps collapse when the answer arrives. Select layers or draft a follow-up while the agent works. Enter queues the next message and Shift + Enter inserts a line break. To change the current task, open the arrow next to **Queue** and choose **Update current task**. Stop pauses the remaining queue. During local rendering, new instructions automatically refine the preview once it is ready. Additional model usage may apply. An @ reference to an image or video sends a thumbnail or eight sampled frames with timestamps and visual change data to the selected model. Reference up to 12 visual assets. Auto-select can optionally include previews of additional media.

- Describe the task. The editor uses your wording and selection to create, refine, rebuild or give advice. Open **+** to upload files, add media from the library or attach a frame. Type @ to reference layers, media, shots and parts. Type “show snapshots” to browse snapshots.
- The agent can draw original work or use existing media. It preserves required originals. For full videos, open **+** → **Add from library** and check required files. Auto-select can add other project media. Remove individual requirements above the input. Use @ for references. Check that independently moving or replaceable objects have their own layers or groups in the preview.
- Select any of the eight most recent previews to continue editing it. Version controls last for this preview session. **Apply to draft** accepts the selected version.
- Before creating a new video, the editor asks for missing pixel dimensions and total duration. Edits reuse the confirmed settings. Specify “1080×1920, 59 seconds, 30 fps” in your request. If the settings differ, choose the request, keep the current settings, or cancel before sending. The editor generates the full film in one pass. You can then refine individual shots on the timeline.
- The Pi coding agent loads the bundled VidBricks Skill. It can search project sources, inspect media metadata, edit `scene.json` and write multi-file React TSX, SVG and Canvas drawings under `drawings/` in a project copy. Continue the same chat to revise the previous scene and sources. Project tools do not grant shell access or install dependencies.
- Imported mixes remain intact. Generated scores keep individual voices and effects on separate tracks. Custom controls are tested one at a time against rendered output. Retry a conditional control on a frame where it takes effect.
- The editor compiles and type-checks components, simulates edits and renders sample frames. Review frames may be sent to the selected model. For custom drawings or image series, vision models may make an additional pass to compare rendered frames with layer and media bindings. This can increase model usage. Failed checks allow up to two automatic corrections. Expand filenames in the preview to inspect the code. Apply changes to the undoable draft, then save to write a separate `src/ai-…/` directory. Keep the entire `src/` tree when copying a project.
- **Refine draft** targets a selection. For instance, select the second title and ask “Change this to Far Side of the Moon, move it 12 pixels right at frame 48 and preserve the other keyframes.” Review the scope and preview before accepting. Changes to the draft require a fresh preview.
- **Rebuild** tests structural edits in a copy. Mark what to keep, compare the result and accept it into the draft. Use History to create checkpoints, compare versions and preview a restore. Save after accepting. Legacy snapshots contain only the document. Complete versions include tracked sources and assets. Back up hidden folders and review private notes and history before sharing.
- Press M to mark the canvas. Reopen a note to move it or select a target. Check the marked time, allowed edit range and outgoing content before previewing. Frames are opt-in. Choose local editing for glow radius or steam density (0–300%).
- Open Version history to compare drafts and protect the current draft before restoring. Compare Build info in the project library with editor help to check the source, fingerprint and active patches.

## Export versions in batches

Open **Versions and production**. Define variables and create alternate openings. Two openings, three sizes, and two languages yield 12 combinations.

1. Check the safe area and crop focus under **Sizes**. Adjust individual layouts.
2. Review translations, wrapping, voice tracks, and subtitles under **Languages**. Lock brand names and replace localized assets.
3. Save, then filter combinations in **Batch export**. Review output names and missing media. Preflight samples large batches or long clips and estimates overlaps from layer bounds. Check important shots visually.
4. Start the queue, pause, resume, or cancel. Retry failed items after fixing them. Outputs and the delivery manifest are under `exports`.

## Downloads and installation

This guide describes the source tree. The [latest release](https://github.com/gobelieve0905/VidBricks/releases/latest) includes installers, release notes, and checksums. When upgrading from 0.4.x or earlier on macOS, save your work, quit the old app and install `VidBricks.app` manually. Verify your projects before removing the old app. The Windows installer reuses the existing folder. Extract the portable build into a new folder. Re-export plugins or MCP configurations that reference the old app path. The current source uses `vidbricks` for npm, the plugin, its marketplace and the production Skill. Reinstall the plugin and migrate projects with previous filenames into separate copies. The macOS bundle ID has changed, so install manually for this transition.

These filenames target 0.5.2. Until publication, choose an available build on the [latest release page](https://github.com/gobelieve0905/VidBricks/releases/latest).

| Download | Requirements | Installation |
|---|---|---|
| [macOS DMG](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.5.2-mac-arm64.dmg) | macOS 13+, Apple silicon | Drag the app to Applications. The app is ad hoc signed. If macOS blocks the first launch, review the prompt under System Settings → Privacy & Security. |
| [macOS ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.5.2-mac-arm64.zip) | macOS 13+, Apple silicon | Extract and open `VidBricks.app`. |
| [Windows installer](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.5.2-win-x64-Setup.exe) | Windows 10/11 x64 | Run the installer to create Start menu and desktop shortcuts. Run a newer installer to update in place. |
| [Windows portable ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-0.5.2-win-x64-Portable.zip) | Windows 10/11 x64 | Extract the entire archive and launch `VidBricks.exe` or `VidBricks.cmd`. |
| [Video production Skill](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-Skill-v0.5.2.zip) | Agent Skills client | Import the entire `skills/vidbricks/` directory, including assets and references. |
| [SKILL.md](https://github.com/gobelieve0905/VidBricks/releases/latest/download/VidBricks-Skill-v0.5.2.md) | Client with project context | Add the file using your client’s Skill installation process. |
| [SHA-256 checksums](https://github.com/gobelieve0905/VidBricks/releases/latest/download/SHA256SUMS.txt) | All packages | Match the filename and verify the checksum. |
| [npm CLI package](https://github.com/gobelieve0905/VidBricks/releases/latest) | Node.js 22.19+ | Install with npm. |

Automatic updates are off by default. Enable automatic updates on the home screen to check for stable releases, verify package checksums, and install updates when no project is running. To update manually, replace the app in Applications on macOS or run the Windows installer. Both preserve settings and project folders.

Builds with [editor, Node and AI hotfix support](docs/hotfix.md) check for signed patches when no newer full release is available. Manual checks apply signed revocations and stage eligible rollouts. After installation, new tasks use the updated logic. UI changes reload when saved and idle. Run `vidbricks hotfix diagnose` for a local report. Use `vidbricks hotfix status` to see the active revision or `vidbricks hotfix rollback` to revert one revision. Earlier builds need one full upgrade first.

On Windows, close the project library before updating. When upgrading an installation that contains the legacy engine, the installer moves its application files to a sibling folder ending in `.legacy-date-time`. If a file is busy, it attempts to restore the previous version and stops the upgrade. Use a dedicated installation folder and extract portable builds to fresh directories. Run the application's `studio-agent.cmd check --layers` from a project folder to use the bundled Node.js runtime.

## Quick start

### Desktop

1. Choose English or simplified Chinese in the project library. New windows inherit the selection. Save your edits before changing the language in an individual tab.
2. Open a trusted project in the default browser. Move a title, edit its contents, and play the preview. The inspector can dock on either side or float.
3. Choose **Prepare offline rendering** under **Plugins and tools**. The initial download is about 106 MB on macOS or 249 MB on Windows. Once verified, the tools work offline for stills and video. Editing works before setup.
4. Save and export. Existing files are protected. The desktop app includes the project runtime. The standalone CLI requires npm dependencies and, for MP4 encoding from source on macOS, the Swift compiler.

Both platforms use the standalone [Chrome for Testing](https://github.com/GoogleChromeLabs/chrome-for-testing) renderer. macOS uses AVFoundation. Windows x64 also obtains ffmpeg and ffprobe from [Gyan's FFmpeg 9.1 release](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) and requires the system `tar.exe`. These separate downloads keep their licenses and documentation in the user's tool cache.

**Offline setup** requires the original ZIP files. On macOS, download the [arm64 renderer](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/mac-arm64/chrome-headless-shell-mac-arm64.zip) and run `vidbricks prepare --archive chrome-headless-shell-mac-arm64.zip`. On Windows, download the [x64 renderer](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/win64/chrome-headless-shell-win64.zip) and [FFmpeg essentials](https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip). Choose **Import ZIPs** in **Plugins and tools** or run this command from the folder containing both files.

```powershell
vidbricks prepare --archive chrome-headless-shell-win64.zip --encoder-archive ffmpeg-9.1-essentials_build.zip
```

### Generate a project from a prompt

The standalone Skill lets your current AI client work directly with the template. The CLI generation command requires Node.js 22.19+, npm, Pi, and a configured model. Run the following from the folder containing the downloaded CLI package. Stop the VidBricks server before running the final command, or run it in a second terminal.

```sh
npm install -g ./vidbricks-0.5.2.tgz
vidbricks prepare
vidbricks setup
vidbricks generate ./my-video \
  --prompt "Create a 1920×1080 café opening video lasting 5 seconds. Make the title, background, and props independently editable."

cd my-video
npm run check
npm run render
npm run studio
```

From a source checkout, you can specify the level of detail by scene or object. This example groups the second scene’s background and decorations while keeping individual parts of the cup editable.

```sh
node bin.mjs generate ./coffee \
  --prompt "Make a five-second café video. Show the café name in Scene 1 and a steaming cup in Scene 2." \
  --layer-level L1 --layer-override "Scene 2=L0" --layer-override "Scene 2/Cup=L3"
```

Repeat `--layer-override` once per scope, using `/` for nested paths. Flags take precedence over instructions for the same scope in `--prompt` or `--brief`. The CLI validates the options and passes them to the model. Use `check --layers` to validate the structure and inspect the actual layers in VidBricks.

You can also start from the template without AI.

```sh
vidbricks init ./my-video
cd my-video
npm ci --ignore-scripts
npm run studio
```

### Import an older project

Select a folder containing `vidbricks-project.json` in the project library. After a read-only scan, choose a new directory outside the original for the converted copy. You can also use a separate installation of the current CLI from the old project directory.

```sh
vidbricks scan
vidbricks migrate ../video-copy
cd ../video-copy
npm ci --ignore-scripts
npm run check
npm run studio
```

The original stays untouched. See `migration-report.json` in the copy. Conversion supports a subset of layered projects. Review diagnostics for custom drawing code, runtime dependencies, and missing assets. To use a finished video, import the MP4 into the media library. See the [layer contract](LAYERS-V1.md).

To enable the animation clock in a converted project, run `vidbricks migrate-animation ../timed-copy --stretch cards:a`. Substitute your layer ID or omit `--stretch` to keep the original speed. The new folder keeps your drawing sources, media library and saved edits. It uses the current CLI package and lockfile. Install and check the copy as shown above.

### Export a composition

With the CLI installed, replace `Intro` with a composition ID from your project. Each invocation exports one video.

```sh
vidbricks render --composition Intro Intro.mp4
```

Add `--fps 24` to set the output frame rate (1–120, up to three decimal places). Omit it to use the project rate. In the editor, save a named version in Version history, edit and save another version, then choose Export → Saved versions to render a separate MP4 for each selection.

## Media, grouping and edit checks

Pass `--asset ./cup.png --asset ./logo.png` to `generate` to import copies. The model receives relative paths and available metadata. Inspect images, video frames and audio in a client with access to the originals. Run `vidbricks assets` in a project to list media. Use `--group-by type` for similar layers, `object` (default) for subjects, effects and attached audio, or `auto` for intent-based grouping. Local instructions can override this per shot independently of L0–L3.

If `vidbricks-checks.json` is present, `check --edits` and `video_check` replay the requested edits independently without saving them. See the [acceptance examples](skills/vidbricks/references/editability.md). Check actual frames and sound separately.

## Codex plugin

Install VidBricks and make Node.js 22.19+ available to Codex. The plugin includes an editing Skill and local MCP configuration. It works with open projects without Pi.

- **GitHub marketplace** — Add `gobelieve0905/VidBricks` as a marketplace source in Codex and install VidBricks.
- **Local marketplace** — Download `VidBricks-Codex.zip` from [Releases](https://github.com/gobelieve0905/VidBricks/releases) or export it from **插件与工具**. Extract it to a permanent folder, including hidden files. Add that folder as a local marketplace and install the plugin.

See the [installation and verification guide](plugins/vidbricks/README.md). For MCP alone, copy the Codex MCP configuration from VidBricks to use the bundled Node runtime.

1. Call `studio_projects` and choose the project and active window with the user.
2. Read the frame, selection, draft revision, and layer state with `studio_layers`.
3. Preview the edit with `studio_preview` and explain its scope.
4. After confirmation, call `studio_apply`. Undo, redo, or save in VidBricks.

The CLI, MCP server, Pi extension, Node plugin, and external clients share layer operations and conflict checks. A cloud ChatGPT session cannot directly access a local stdio process. See [AI and MCP integration](CHATGPT.md).

## Standalone video production Skill

Import the [full ZIP](https://github.com/gobelieve0905/VidBricks/releases/latest) with its template, lockfile, and local plugin package in `assets/project/`. Rendering requires Node.js, npm, and project dependencies. The [single-file version](https://github.com/gobelieve0905/VidBricks/releases/latest) is intended for environments with an existing project or CLI.

Describe which parts should move independently or specify a layer level. Levels control editability, with the same visual quality requirements throughout.

| Level | Editable parts |
|---|---|
| L0 | The scene as a whole, plus explicitly requested objects |
| L1 (default) | Background, subject, key text, and separate audio tracks |
| L2 | Individual objects, text blocks, effect groups, and entrance and exit timing |
| L3 | Nested parts with independent transforms, replacement, timing, and duplication |

The most specific setting wins. Unspecified objects inherit their parent’s level. Lowering a level does not automatically merge existing layers. Preserve layer IDs and saved edits when revising a project.

Object groups include separate editable tracks for sound effects and music. Both follow their owner. A shared song continues across shots using source offsets. Request an independent soundtrack for one global track. Copy the full animation to include its sound, or adjust volume and delay in the audio panel. See [sound bindings](LAYERS-V1.md#操作与-ui-音效).

The built-in Stage handles selection, transforms, drafts, and export. Most creative changes belong in the project manifest and `src/art.tsx`. Run `node scripts/package-skill.mjs` to build the [Skill](skills/vidbricks/).

## Clip duration and animation

In new projects, select **自适应停留** (Adaptive hold) for titles or banners. Extending the out point from frame 62 to 177 moves an 11-frame exit from frame 51 to 166. A sound bound to the start of the exit follows it. Bound music follows the subject. See [animation and sound sync](LAYERS-V1.md#动画与音效同步).

[Import older projects](#import-an-older-project) into a separate directory. The local service prefers port 43823 on 127.0.0.1. If the library detects an older service, keep it on a separate port, stop it, or cancel. Save work before stopping the service as this disconnects old editors. If it refuses to stop, cancel any tasks in the old app or wait for completion. Incompatible services cannot share a data folder. An unrelated listener triggers an automatic port change. Run `npm run check -- --edits` to simulate timeline changes. For a trusted project, `npm run check -- --frames` samples layers expected to stay visible. The generation command can request one corrective pass for unexpectedly transparent frames.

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
| [Production Skill](skills/vidbricks/SKILL.md) | Generating and checking projects |
| [Client configuration](CHATGPT.md) | External AI, Pi, CLI, MCP |

## Development

Use Node.js 22.19+ and npm.

```sh
npm ci
npm test
npm pack
```

Desktop builds use Node.js 24.22.1 and share an [icon source](assets/vidbricks-icon.svg). Set `VIDBRICKS_OUTPUT` to a fresh output directory or use the default `releases`.

- On Apple silicon, run `macos/package-release.sh` to create a DMG and portable ZIP.
- Windows x64 builds require the system `tar.exe`, the .NET Framework 4.8 compiler and [Inno Setup 6.7.4](https://github.com/jrsoftware/issrc/releases/tag/is-6_7_4). Set `VIDBRICKS_ISCC` to the full path of that version's `ISCC.exe` or put its folder on PATH. Run `.\windows\build.ps1` in PowerShell. It verifies the installer compiler, Node.js distribution, dependencies and notices before building the installer, portable ZIP and CLI archive.

The release workflow builds both platforms for release tags and generates SHA-256 checksums. Windows checks cover the project library, migration to a copy, browser input, installed and portable file parity, plugins and shortcuts. System drag and drop and display scaling depend on the device. macOS packages are ad hoc signed and unnotarized. The Windows installer is unsigned.

## Contributing and support

- [Contribution guide](CONTRIBUTING.md)
- [Report a bug](https://github.com/gobelieve0905/VidBricks/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/gobelieve0905/VidBricks/issues/new?template=feature_request.yml)
- [Other feedback](https://github.com/gobelieve0905/VidBricks/issues/new?template=other.yml)
- [Security policy](.github/SECURITY.md) · [Report a vulnerability privately](https://github.com/gobelieve0905/VidBricks/security/advisories/new)

## Privacy

VidBricks does not read cookies, sessions, or login credentials from other clients or proxy model requests. AI features use the account and model configured in the corresponding client. Projects, drafts, and local sessions stay in your chosen directory or the local app data folder. Keep credentials, private projects, QA data, and local builds out of the repository.

<a id="commercial"></a>

## License

This project is open source under AGPL-3.0. For closed-source use in enterprise environments or commercial support, contact the author for commercial licensing.

Commercial and enterprise use is also permitted under the terms of AGPL-3.0. Third-party content remains subject to its own licenses.

[Full license](LICENSE) · [Contact the maintainer for commercial licensing](https://github.com/gobelieve0905)
