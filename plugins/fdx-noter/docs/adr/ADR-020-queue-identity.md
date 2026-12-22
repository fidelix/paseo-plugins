# ADR-020: Bind queued notes by resource ID

Accepted · 2026-12-21 · Extends ADR-014

The composer clears when Paseo accepts a queued send, but no user row exists until dispatch. Extending title matching would confuse repeated titles and discarded chips.

Subscribe to the agent queue during the existing unbound retention period. Use the queue item's ID and FDX Noter's external resource IDs to persist the binding immediately. Dispatch no longer needs to happen within the matching window. Keep the existing seven-day, 200-entry history policy and direct-send fallback. Reclaim a withdrawn item when its chip reappears.

If a provider omits the cards, show an escaped, read-only summary using the existing stylesheet without modifying host nodes. No prompt or queue contents are changed.
