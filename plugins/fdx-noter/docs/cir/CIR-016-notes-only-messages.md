# CIR-016: Messages made only of notes stay in the chat

## Intent
Show a message that holds only notes, whether it was sent directly or waited in the queue, and keep it after a reload.

## Cause
Paseo stores the typed text of a message without its text attachments, and its app does not add a stored message whose text is empty (checked in 0.22.4). A direct send is visible until the chat reloads, because the app drew it first. A queued one is never drawn.

## Behavior
- GIVEN notes and an empty message box, WHEN the user sends or queues with Enter or the send button, THEN the message text is "See my N notes." in the app's language.
- GIVEN typed text, THEN it is sent unchanged.
- GIVEN Enter or a click that sends nothing, THEN the message box is empty again within a second.
- GIVEN a sent message without its cards, THEN its notes are listed inside the bubble, above the text, on the device that sent it.

## Constraints and decision
The line goes to the agent too, so it is short and in the app's language: English would invite an English reply. This is the one exception to CIR-011's rule that the prompt is unchanged.

A plugin timeline row written by the daemon was rejected: such rows carry no turn ID, so between two turns they join them, and Paseo's collapsed view could then hide the previous reply.

Paseo returns the attachments of an edited queued message as its own, not the plugin's, so the line stays in the message box there. Clearing it would lose the message again.

Not covered: a long press on the send button, iOS and Android, and messages sent before this change.

2026-12-27
