# AGENTS.md

## Overview

`fdx-noter` is FDX Noter, a fork of [paseo-annotate](https://github.com/iicdii/paseo-annotate) v0.5.0 (minimum Paseo `>=0.22.0`). It lets users select passages in assistant replies and attach them as notes: a comment, a reaction or quick label, dictated text, pasted images. Notes keep persistent numbered highlights with badges on the reply, are listed inside the composer, and earlier reply paragraphs can be searched from the composer attachment menu.

- The note field, highlights, badges and the composer list run on desktop and web only.
- On iOS and Android, all DOM features are disabled and the attachment picker and React Native quote list remain available.
- Keep runtime `dependencies` empty in `package.json` so users install cleanly without an npm shrinkwrap lockfile.

## Commands

```bash
npm install
npm run typecheck
npm test
```

Local installation into a running Paseo daemon:

```bash
paseo plugin install "$PWD"   # first time
paseo plugin reload fdx-noter
```

## Directory Layout

- `index.client.tsx`: client runtime entry. Registers the attachment source, ComposerPill, settings screen and two agent shortcuts. Installs DOM layers only on desktop/web.
- `index.server.ts`: daemon subprocess entry. Registers the `preferences` settings document and the `noter.search`, `noter.report-focus`, `noter.transcribe`, `noter.save-image` RPCs and the `noter.prefs` subscription.
- `shared/`: runtime-neutral contracts and pure helpers bundled into both client and server (`contracts.ts`, `format.ts`, `labels.ts`, `settings.ts`, `paragraphs.ts`).
- `client/`: client-only state, i18n, attachment source definition, anchor matching, and runtime coordination (`runtime.ts`, `store.ts`, `anchor.ts`, `source.ts`, `i18n.ts`, `i18n-resources.ts`).
- `client/composer-pill.tsx`: cross-platform quote list. Use SDK controls, keep browser operations behind the runtime bridge and pure display logic in `client/popover-plan.ts`. Leave attachment layout to Paseo.
- `client/settings-screen.tsx`: settings UI; `client/note-plan.ts`: pure draft rules for the note field.
- `client/dom/`: browser DOM modules (`host.ts`, `text.ts`, `selection.ts` for the note field, `voice.ts`, `rows.ts` for the composer list, `highlights.ts`).
- `server/`: daemon-only RPC implementations (`search.ts`, `transcribe.ts`, `images.ts`).
- `test/`: `node --test` unit tests (`*.test.ts`).
- `docs/`: architecture guide, ADRs, and CIRs (see `docs/README.md`).

## Runtime Boundaries and Hard Constraints

- **`shared/` isolation**: modules under `shared/` may import only `@getpaseo/plugin` root exports, `zod`, and other `shared/` modules. Never import React, React Native, Node APIs, `@getpaseo/plugin/client`, or `@getpaseo/plugin/server` (including type-only and transitive imports).
- **No DOM lib in `tsconfig.json`**: do not add `"DOM"` to `compilerOptions.lib` and do not add `/// <reference lib="dom" />`. Client code also runs on React Native (iOS/Android). Guard every browser-only path with `isWeb()` from `client/dom/host.ts`.
- **Single selector contract**: keep all Paseo host DOM selectors exclusively in `client/dom/host.ts`. Do not scatter host selectors across other modules.
- **Do not mutate Paseo's DOM**: paint highlights via the CSS Custom Highlight API and render badges in a separate shadow-root overlay. The one node FDX Noter adds inside Paseo's tree is the composer list in `client/dom/rows.ts`, placed before the attachment tray; never change Paseo's own nodes (ADR-019).
- **No layout animation**: animate `transform` and `opacity` only. The voice meter must not reflow the page.
- **Safe DOM rendering**: never interpolate user text, quoted passages, or translations into `innerHTML`. Use `textContent` and `setAttribute`.
- **Clean teardown**: release all timers, event listeners, `MutationObserver` instances, `CSS.highlights` entries, injected `<style>`/overlay elements, and the `globalThis` coordinator when the last instance unloads.

## Translations

- UI copy lives in `client/i18n-resources.ts` across all 9 Paseo app languages: `en`, `ko`, `ja`, `zh-CN`, `es`, `fr`, `pt-BR`, `ru`, `ar`.
- Whenever you add, rename, or change a UI text key, update all 9 languages together and ensure `npm test` passes (including `defineTranslations` validation). FDX Noter's own strings live under the `noter` group: English and Portuguese are written out, the other seven reuse English.
- Prompt text sent to agents in `shared/format.ts` is intentionally fixed English regardless of app locale.

## Documentation

- Record new architectural or design decisions as ADRs under `docs/adr/`, and record behavior-changing work as CIRs under `docs/cir/`. See `docs/README.md` for naming, templates, and guidelines.
- `OVERVIEW.md` is the Paseo plugin registry listing page. Never include `paseo plugin add`, `npm install`, or `npm i` anywhere in `OVERVIEW.md` or `OVERVIEW.*.md`.

## Fork rules

- Every runtime identifier differs from Annotate's (`globalThis` key, localStorage keys, `CSS.highlights` names, `data-*` attributes, RPC names, source title "Note"), so neither plugin reads the other's state or chips. Keep it that way when porting upstream changes.
- `docs/adr` and `docs/cir` up to ADR-018 and CIR-008 are upstream history, written in Korean. New decisions for FDX Noter go after them, in English.
