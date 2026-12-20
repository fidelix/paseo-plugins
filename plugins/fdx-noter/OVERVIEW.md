FDX Noter lets you reply to parts of an agent's answer. Select text in a reply and a small note field opens on it. Type a comment, press a thumb, pick a quick label, paste a screenshot or press Space and talk. Enter adds the note to the message box, and everything goes out with your next message, so your own prompt stays clean.

Noted text stays highlighted in the reply with a numbered badge, colored by its reaction, even after you scroll away and back. The message box lists every note with its passage and comment, so you can see what will be sent. Hover a row to edit, jump to the passage or remove it. Click a badge in the reply to edit the note in place, or delete it with a short Undo notice.

## Settings

Open Settings → Plugins → FDX Noter to choose whether the field opens on selection or after a small bar, whether dictation waits for Space or starts on its own, whether notes save themselves after dictation or a click away, whether the cursor moves to the message box after a note, and whether notes are listed inside the message box. The quick labels are a plain list you can rewrite: an emoji, the label, and an optional instruction for the agent after a `|`.

## Keys

In the note field, Enter adds, Shift+Enter starts a new line, Escape closes, Space in an empty field dictates, and Alt+1 to Alt+0 apply labels (macOS desktop). Cmd+C with nothing selected in the field copies the selected reply text. On desktop or web, Mod+Shift+L opens the field on the current selection and Mod+Alt+L adds it without a note. Mod is Cmd on macOS and Ctrl elsewhere.

## What the agent receives

```
[Note 2] 👎 Not this
> the passage you selected
Instruction: Do not do this. Drop it, or propose another way and say why.
Comment: your comment
```

The format is the same in every app language. Code selections keep a code fence. When the selected text is short or appears more than once in the same reply, the block also includes the nearest heading and a short snippet of surrounding text so the agent can tell which occurrence you meant.

## Attaching from earlier replies

The composer's attachment menu gets a Note entry. It searches paragraphs of earlier replies, starting with the chat on screen, and attaches the one you pick. These chips carry no number and no comment.

## Data

Selected text, brief surrounding context, your comments, labels and image paths go to the agent's provider with your message, like anything else you send. Dictated audio goes to the speech service configured for Paseo dictation. Pasted images are written to the daemon machine's temp directory. To restore highlights after the app reloads, the app keeps recent notes in local storage for up to seven days. Nothing is sent anywhere else.

## Requirements and limits

- Paseo 0.22.0 or later.
- The note field, highlights and the message box list work in the desktop and web apps. On iOS and Android use the Notes pill and the attachment search.
- Dictation needs the OpenAI speech provider (or a compatible server) in Paseo's dictation settings.
- Paseo has no plugin API for selecting chat text, so the plugin reads the app's markup. A later Paseo release may need a plugin update.
- The UI is in English and Portuguese, with Annotate's translations for the strings it inherited in seven more languages.
