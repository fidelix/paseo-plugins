# FDX Noter

Select text in an agent reply, react to it or leave a short note (typed or spoken), and send it with your next message.

FDX Noter is a fork of [Annotate](https://github.com/iicdii/paseo-annotate) v0.5.0 by iicdii (MIT). It keeps Annotate's anchoring, highlights, numbering and sent-message previews, and changes how a note is made and shown. The plugin ID is `fdx-noter`, and its highlights, storage, settings and RPCs never touch Annotate's. Disable Annotate while FDX Noter is on, or both will open a box on every selection.

What changed from Annotate:

- Selecting reply text opens a one-line note field right away. Enter adds the note, Escape drops it. Turn off "Open the note field right away" to get Annotate's bar first; typing a letter or Space on the bar still starts a note.
- A thumbs up sits beside the field, and hovering it reveals thumbs down. On an empty note a thumb saves at once, as a reaction.
- Quick labels (verify this, give me an example, out of scope and so on) live behind the tag button and on Alt+1 to Alt+0. A label with an instruction sends it to the agent. Edit, reorder and add labels in the plugin settings; changes save as you type.
- Space in an empty field starts dictation; the mic button does the same. Press Space while recording to stop, or pause for five seconds. Change the pause under Dictation → Stop after silence (1.5–30 seconds). Set dictation to "Start listening when the field opens" to talk right after selecting.
- Auto-save, on by default, saves a note when dictation ends, and when you click away from a note you started.
- An option moves the cursor to the message box after a note is added.
- Pasting an image into the field attaches it. The server saves it to a temp file and the note sends its path.
- Notes are listed inside the message box (desktop and web) with their number, label, passage and comment, instead of collapsed chips. Hover a row to edit, jump or remove. The Notes pill in the composer toolbar lists them on every platform and has thumbs per note.
- Highlights and badges are green for thumbs up, red for thumbs down and violet for other labels.

The mocks that led to this are in [`design/mocks.html`](design/mocks.html).

## Dictation

Paseo gives plugins no dictation API, so the app records with the microphone and the plugin server sends the audio to the OpenAI-compatible service configured for Paseo dictation (`features.dictation.stt` in `$PASEO_HOME/config.json`, then `OPENAI_STT_*` and `OPENAI_*` variables, the same order Paseo uses). Only the `openai` provider works; with local speech-to-text the field says so after you record.

## What the agent receives

```
[Note 3] 🔍 Verify this
> the passage you selected
Instruction: This looks like an assumption. Verify it against the actual code before relying on it.
Image: /var/folders/.../fdx-noter/note-1766230000000-a1b2c3.png
Comment: your comment
```

The label, instruction and image lines appear only when the note has them. `Comment:` stays last.

## Requirements and limits

- Paseo 0.22.0 or later, in both the daemon and the app.
- Selection, the note field, highlights, badges and the message box list work in the desktop and web apps. On iOS and Android use the Notes pill and the attachment search.
- Alt+1 to Alt+0 apply labels on macOS desktop. On Windows, Linux and the web app Paseo binds Alt+digits to tab and workspace switching first; use the tag button there.
- The message box list and the selection field read Paseo's markup (`client/dom/host.ts`). A later Paseo release may need an update there.

## Develop

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"   # first time
paseo plugin reload fdx-noter
```

See [AGENTS.md](AGENTS.md) for runtime boundaries and [docs/](docs/) for upstream design history.
