# Contributing to Cutline Studio

Thank you for helping. Small fixes can go straight to a pull request. For anything bigger, open an issue first so
we can agree on the approach.

## Set up

```bash
npm install
npm run dev:app      # start the desktop app
npm test             # every package's tests
npm run typecheck
```

You need Node.js 24. `npx vite --mode demo` serves the editor in a browser with a sample project, which is the
quickest way to work on the interface.

## Where things go

- **Edits to the timeline** belong in `packages/engine` as pure functions: a project goes in, a new project comes
  out. They get tests there.
- **Anything drawn** has to look the same in the preview (`src/lib/gl.js`) and the export (`electron/export.cjs`).
  Change both, and add an export test that checks a pixel.
- **Assistant tools** are described in `electron/agent.cjs` and carried out in `src/agentTools.js`. Each call
  should be one undoable change.
- **New calls to the desktop side** go through `electron/preload.cjs`, and need a stand-in in
  `src/demo/bridge.js` for the browser demo.

## Pull requests

1. Branch from `main`.
2. Keep one topic per pull request, and add tests for what you change.
3. Run `npm test` and `npm run typecheck`.
4. Add a line to the *Unreleased* section of `CHANGELOG.md` if people will notice the change.
5. For interface changes, include a screenshot in both the light and the dark theme.

Write interface text and comments in plain English. Never commit API keys, certificates or your own footage.

## Releasing (maintainers)

1. Set the version in `package.json`, and move the *Unreleased* notes under it in `CHANGELOG.md`.
2. Merge, then tag: `git tag v0.3.0 && git push origin v0.3.0`.

The tag builds the Windows installer, publishes the release and pushes the container image.
