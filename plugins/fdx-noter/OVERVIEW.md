FDX Noter lets you comment on exact passages of an agent's reply. Select some text, type or dictate a short note, and it goes to the agent with your next message, together with the passage it refers to.

![Selecting three passages in a reply and adding a typed note, a thumbs down and a Verify this label](https://raw.githubusercontent.com/fidelix/paseo-plugins/main/plugins/fdx-noter/assets/add-notes.webp)

## How it works

1. Select text in a reply. A one-line note field opens next to it.
2. Type a comment and press Enter, or use one of the buttons in the field:
   - **Thumbs up or down** saves a reaction at once when the note is empty. Hover the thumbs up to reach the thumbs down.
   - **Quick labels**, behind the tag button, mark a passage as "Verify this", "Out of scope", "Needs tests" and so on. A label can carry an instruction for the agent.
   - **The microphone** dictates the note.
3. Send your message as usual. The notes go with it.

You can also paste up to four images into a note. Escape closes the field without adding a note.

Noted passages stay highlighted in the reply with a numbered badge: green for thumbs up, red for thumbs down, violet for other labels and blue for plain notes. Click a badge to edit its note.

![Three highlighted passages in a reply, with the matching notes listed inside the message box](https://raw.githubusercontent.com/fidelix/paseo-plugins/main/plugins/fdx-noter/assets/notes-in-message-box.png)

The message box lists each note with its passage and comment, so you can check what will be sent. Hover a row to edit the note, jump to its passage or remove it. The **Notes** pill above the message box opens the same notes in a larger list, where you can also change a reaction or undo a deletion.

If you send notes without typing a message, FDX Noter adds a short line such as "See my 2 notes." so the message stays visible in the chat.

![The Notes pill open in the light theme, with a comment and a reaction](https://raw.githubusercontent.com/fidelix/paseo-plugins/main/plugins/fdx-noter/assets/notes-list.png)

## Dictation

Press Space in an empty note field and talk. Press Space again to stop, or pause for five seconds. The note is saved when the text comes back.

![Dictating a note with Space, then the transcribed note appearing in the message box](https://raw.githubusercontent.com/fidelix/paseo-plugins/main/plugins/fdx-noter/assets/dictate-note.webp)

Dictation uses the OpenAI speech settings of Paseo dictation on the host, so it needs an OpenAI-compatible service and API key set up there. It does not work with Paseo's local speech-to-text. Everything else in the plugin works without it.

## Requirements

- Paseo 0.22.0 or later, in both the daemon and the app.
- The note field, highlights, badges and the list inside the message box work in the desktop and web apps. On iOS and Android, use the **Notes** pill and the attachment search.
- FDX Noter is a fork of [Annotate](https://github.com/iicdii/paseo-annotate). Disable Annotate while FDX Noter is on, or both open on every selection.
- The newer controls and the settings are in English and Brazilian Portuguese. Other app languages show them in English.

## Settings

Open **Settings > Plugins > FDX Noter** to choose:

- whether the note field opens right away or after a small bar
- whether dictation is off, starts with Space or the microphone button, or starts when the field opens, and how long a pause ends it
- whether notes save themselves when dictation ends or when you click away
- whether to focus the message box when adding a note without Enter
- whether notes are listed inside the message box or stay as Paseo's attachment chips
- your quick labels: up to ten, each with an emoji, a name and an optional instruction for the agent

## Keyboard shortcuts

Mod is Command on macOS and Ctrl elsewhere.

| Shortcut | Action |
| --- | --- |
| Mod+Shift+L | Open the note field on the selected text |
| Mod+Alt+L | Add the selected text without a comment |
| Enter | Save the note and focus the message box |
| Shift+Enter | Start a new line |
| Space | Start dictation in an empty field or stop a recording |
| Alt+1 to Alt+0 | Apply a quick label (macOS desktop app) |
| Escape | Close the field |

On Windows, Linux and the web, Paseo uses Alt with a digit to switch tabs and workspaces, so pick labels with the tag button there.

## What the agent receives

Each note is sent as plain text with English field names. Your comments and quoted passages keep their original language:

```
[Note 3] 🔍 Verify this
> the seat table already locks rows
Instruction: This looks like an assumption. Verify it against the actual code before relying on it.
Comment: Check the group booking path too.
```

The instruction and comment lines appear only when the note has them. Pasted images are sent as file paths. When the passage is short or appears more than once in the reply, the note also includes the nearest heading and some of the text around it.

To attach a paragraph from an earlier reply, choose **Note** in the composer's attachment menu and search for it.

## Data

- **Notes:** the passage, nearby text, comment, label and image paths go to the agent's provider with your message.
- **Dictation:** the recording goes through the Paseo host to the speech service configured there, which is OpenAI unless you set another address.
- **Images:** pasted images are saved in the host's temporary folder, where the agent can open them. The plugin does not delete them.
- **On your device:** the app keeps recent notes in local storage for up to seven days, so highlights return after a reload.
