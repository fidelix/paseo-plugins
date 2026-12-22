# ADR-019: Note field, quick labels, plugin-side dictation and notes listed in the composer

## Status

Accepted

- Date: 2026-12-20
- Decided by: maintainer
- Related: [CIR-009](../cir/CIR-009-note-field-reactions-voice-and-composer-rows.md), [ADR-006](ADR-006-fixed-english-agent-format.md), [ADR-018](ADR-018-paseo-022-compact-attachments-and-composer-pill.md)

## Context

Annotate asks for two steps before a comment (the "Add to chat" bar, then the comment card), and Paseo 0.22 collapses its chips into one line with a count, so the user cannot see what goes out with the message. The fork wants a one-step note, reactions, quick labels with instructions for the agent, dictation and pasted images.

Facts that shaped the decision:

- Paseo has no plugin API for dictation or for drawing inside the composer above the text. `PluginComposer.attachments` lists only this plugin's attachments.
- In Paseo 0.22.1 the attachment tray (`composer-attachment-tray`) is a direct child of the composer's input wrapper, rendered before the text surface, and exists only while attachments exist. Every entry in it carries a `composer-…-pill` test id.
- Paseo's keyboard layer listens on `window` in the capture phase. It binds Alt+Digit on Windows, Linux and web, but not on macOS desktop.
- Animating `height` for a voice meter reflows the page every frame.

### Options for showing notes

#### A. List notes inside the composer, before the tray

- Pros: the user sees every note, its label and comment where the message is written.
- Cons: adds a node of ours to a React-managed parent; a Paseo release that moves the tray breaks it.

#### B. Only the composer pill and its popover

- Pros: official API, works on mobile.
- Cons: one click away; the collapsed chips stay unreadable.

### Options for dictation

#### A. Record in the app, transcribe in the plugin server with Paseo's dictation settings

- Pros: same service and credentials as Paseo dictation, no new setup.
- Cons: reads `config.json` itself; only the OpenAI-compatible provider works.

#### B. Web Speech API

- Cons: not available in Electron.

## Decision

- Notes are listed inside the composer (option A) on desktop and web, with the pill (option B) on every platform. `client/dom/rows.ts` inserts one shadow-root node right before the tray and never changes Paseo's nodes. A sibling CSS rule hides the tray only when its entry count equals the listed notes, so picker chips and other attachments stay visible. A sync repairs the node if a render drops it.
- Dictation records with `MediaRecorder` in the app and the server RPC `noter.transcribe` posts it to `/audio/transcriptions` using `features.dictation.stt` from `$PASEO_HOME/config.json`, then `OPENAI_STT_*` and `OPENAI_*`, the order Paseo uses.
- Pasted images go through `noter.save-image`, which writes them to the daemon's temp directory; the note sends the path.
- The agent format gains the label on the header line, then `Instruction:` and `Image:` lines. `Comment:` stays last, because edits rewrite everything after it (ADR-012).
- Labels are host settings (`preferences` document, version 2: version 1 stored auto-save off, the migration turns it on). The settings screen edits them as rows that save after a short pause. Alt+1 to Alt+0 apply them; the key is matched on `event.code` because Option+digit types symbols on macOS.
- Motion in the note field and the list uses `transform` and `opacity` only. The voice meter scales fixed-size bars inside a `contain: strict` box.

## Consequences

- Good: one step from selection to note, notes readable before sending, reactions in one press, no extra dictation setup.
- Accepted: the composer list depends on the tray position in Paseo 0.22.1 (`client/dom/host.ts`); Alt+digits lose to Paseo's own bindings outside macOS desktop; local speech-to-text is not supported.
- Follow-up: move the list to an official composer API if Paseo adds one.
