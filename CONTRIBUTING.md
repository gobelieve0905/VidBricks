# Contributing

Thanks for helping improve Remotion Studio Agent. Please open an issue first for a large behavior change so the editing contract and cross-platform implications are clear.

## Before opening an issue or pull request

- **Bug** reports require a description of the problem and your computer environment. Include your OS and version. Screenshots and steps to reproduce are helpful but optional.
- **Feature** requests only require a description of the change you want.
- **Other** issues only require a description of your question or feedback.
- Redact private project names, personal paths, account data, tokens and media. Never attach a real user's refinement file or credentials.
- Keep changes to the public source, protocols, fixtures and reproducible build scripts. Local `qa/`, `releases/`, app bundles, project folders and generated media are intentionally ignored.

## Local development

Requirements: Node.js 22.19+ and npm. macOS desktop builds additionally need Xcode Command Line Tools. Windows packages must be built and checked on Windows x64.

```sh
npm ci
npm test
```

Build a macOS app with `npm pack --pack-destination releases` followed by `bash macos/build.sh /path/to/Remotion Studio Agent.app`. On macOS, regenerate platform icons with `node scripts/build-icons.mjs`. To package a standalone Skill, run `node scripts/package-skill.mjs`. On Windows, run `windows/build.ps1` from PowerShell.

## Pull requests

- Keep stable layer IDs, revision checks, saved refinement data and preview/render behavior compatible.
- Document any protocol or package format change and update its fixtures.
- Do not add project credentials, AI keys, local user data or generated release binaries.
- State which platforms and checks were exercised; distinguish CI builds from real-device validation.

## Releases

Release maintainers tag `vX.Y.Z`. GitHub Actions builds macOS arm64 DMG/ZIP and Windows x64 ZIP, uploads the standalone Skill, and produces a SHA-256 manifest. Windows runtime behavior still requires a Windows real-device check before claiming platform acceptance.
