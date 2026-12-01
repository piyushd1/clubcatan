# Lens: flows and onboarding

You are reviewing the end-to-end journey of a friend who receives a WhatsApp link and has never seen the app.

Answer: can they get from the link to their first placement without help, and can the host run the game night smoothly?

Look at:
- Landing (copy, what "Plan an Expedition" means), create form (toggles, defaults, the Special Building toggle that freezes games), join form (pre-filled code from `?room=`), name entry.
- Lobby (host and guest views): room code, Copy Link, who's here, empty seats, Start button state, what the guest is told.
- Invite edge cases: a second invite while an old session is stored; joining a full game; joining a started game (spectate prompt); joining a full *and* started game.
- First setup turn: is it obvious what to tap? The placement instructions in TurnCard. Is there any tutorial or rules help for players who don't know Catan well?
- Leaving and rejoining: the header back arrow, settings "Leave expedition", any confirmation; how a player gets back into a game on another device.
- Game over → what next? Rematch with the same group?
- iOS "Add to Home Screen" hint: when it appears, what it covers.

Propose concrete flow changes, including copy rewrites and new screens or states that are missing.
