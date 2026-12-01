# Lens: game state and feedback

You are a game UX designer focused on turn-based multiplayer. Catan has a lot of off-turn activity: robbers, discards, trades, monopolies.

Answer: does the player always know whose turn it is, what just happened, and what they must do next?

Look at, across the screenshot sequence:
- "Your move" vs "<name> is planning": is your turn unmistakable (sound/vibration/colour/banner)? See `client/src/pages/Board.jsx` TurnCard and the PlayerPip turn indicator.
- "Last roll: N" shown before you have rolled (it's the previous player's roll). Dice presentation in general.
- What happened while you weren't looking: resources gained per roll, who stole what, monopoly, knight, trades between others, buildings placed. Is there a log or history? (`client/src/stores/gameStore.js` event handling.)
- Toasts (`pushNotification`): placement, duration, overlap with the player strip, and whether they explain errors in plain language.
- Pending states: ghost placements, Confirm/Reset, what Reset does in setup.
- Robber flow (move → steal chooser), the discard dialog title for non-rollers, incoming trade offers (can you see who else declined?), your own open offer.
- Endgame: game-over overlay, standings, the "how did they win" story (which VP came from where).
- Waiting screens: when it's not your turn for a long time, is there anything useful to look at?

Propose concrete fixes: an event log/ticker, a turn banner with haptics, roll animation, resource-gain chips, a better discard title, and so on.
