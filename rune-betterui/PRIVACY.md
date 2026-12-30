# Privacy

BetterUI runs on your computer and has no server, account or telemetry.

**What reaches the model.** The model writes each card's program in a hidden `<!--betterui … -->` comment, which stays
in the session transcript. When you answer a card (a choice, a form, a chip), the answer is sent to the same session
as your next message, and from there to the provider configured for that session, like anything you type. Values of
`type: "password"` fields are masked and are not part of any saved state, but a form you submit sends what you wrote.
Do not use a card to type secrets you would not paste in the chat.

**What is stored.** In Rune's own plugin stores on your machine, not in files you manage:

- the state of each card in a session (selected options, field values, sliders) so a card survives a reload;
- state shared between cards of one chat (`@name` variables);
- pinned cards (title, kind, program, public variables, theme, date, and the id of the session it came from), across chats;
- the dark and light style you chose;
- whether the board is on, its size, the chalk speed, and the ids of the last 400 chats that got the board note;
- drawings you save (title, script, date and the id of their session), with the pinned cards;
- for the memes: whether they are on, their moods and chance, and the addresses of the last 200 GIFs. The GIPHY key is kept in
  the system's credential store;
- whether reactions are on, their two percentages, and the ids of the last 400 chats that got the reactions note.

Password-field values are excluded from all of it. A card with a password field keeps dots instead of the answer it sent.
Deleting a pinned card removes its snapshot; it does not remove the
program from an existing session transcript.

**Network.** While memes are on, the plugin asks GIPHY (`api.giphy.com`) for a GIF with your key and the two to four words the model wrote for
the reaction, and Rune loads that GIF from GIPHY; nothing else of the chat is sent. That uses `network` and `secrets`. Otherwise it makes
no requests of its own. It also asks for two capabilities: `server-write`, used to post a
card's answer to the local OpenCode server for that session and, while the board is on, to add the board note to each chat's instructions (it goes to your model with the chat), and `embeds`, used by the board to draw in a local page that
comes with the plugin and loads nothing from the network. While the board is off that page is not opened. While reactions are on, a note
goes the same way into each chat's instructions. The animated emojis come with the plugin and are read from your disk.
Images and video named in a card are loaded by Rune's UI
components, like any content in a message, so a model-written card can cause Rune to fetch a URL the model chose.
Links copy their address; nothing opens a browser.

**The optional server half** (`server/`) reads, inside your OpenCode server, the messages of each request to add a short mark beside
them for the model. It stores nothing and contacts nobody.
