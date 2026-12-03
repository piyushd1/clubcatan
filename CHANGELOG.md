# Changelog

Every release of ClubCatan, newest first. Each phase of the [plan](docs/plans/2026-11-30-phases-1-6.md) ends with a release: the version in `package.json` is bumped and a section is added here. When the owner pushes the matching tag (`vX.Y.Z`), the Release workflow publishes that section as a GitHub Release. The version and commit a phone is running show at the bottom of the home screen.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions: [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.2.0] - 2026-12-03

Phase 2.5: table rules. Phone checklist: [docs/verification/2026-12-phase-2-5.md](https://github.com/piyushd1/clubcatan/blob/main/docs/verification/2026-12-phase-2-5.md).

### Added
- Table rules on the Create screen, each with the official value preselected: dice (random or balanced), friendly robber, hidden bank cards, points to win (8-15), discard limit (7 or 9 cards) and a robber that rests during the first 2 rounds.
- The lobby lists the rules and marks house rules; the host can change them before Start, and everyone sees the change.
- Balanced dice deal rolls from a shuffled deck of all 36 combinations, reshuffled when 5 remain; the deck never leaves the server.
- Friendly robber: the robber can't block a player with 2 points or fewer; the board outlines only allowed hexes.

### Changed
- The lobby's "Victory points" row is now "Points to win" and shows the table's real target; the Status tab's target follows it.

## [1.1.0] - 2026-12-02

Phase 2: official rules. Phone checklist: [docs/verification/2026-12-phase-2.md](https://github.com/piyushd1/clubcatan/blob/main/docs/verification/2026-12-phase-2.md).

### Changed
- Longest Road counts trails the official way: a fork's branches don't add up, and a settlement that cuts a road recounts it (F05, F06, F28).
- A road can't connect through an opponent's settlement or city (F09).
- You can only win on your own turn; points gained on another turn win as your turn starts (F07).
- The bank holds 19 of each card (24 for 5-6 players) with the official shortage rule; the bank trade panel shows the counts (F12).
- 6s and 8s never sit next to each other on a new board (F13).
- Trades must give and ask for at least one card, never the same resource on both sides, and can't be accepted while the trader moves the robber (F14, F33).
- Stealing is required when someone on the robber's hex has cards (F15).
- Year of Plenty is one action: choose both cards, then play (F20).
- 5-6 player games use the official deck (20 Knights; 3 each of Road Building, Year of Plenty, Monopoly) and harbors (5 generic, 2 sheep) (F18, F30).
- Colours chosen in the lobby stay through the game; the lobby badge says "Online" (U10).

### Added
- Development card plays are announced, including what Monopoly took from you (U34).
- A toast shows the turn order when the game starts (U10).
- The lobby labels 2-player games and the 5-6 player board with fewer than 5 players "Unofficial" (F17).
- The home screen footer shows the version and commit.

### Fixed
- Dev cards bought during Special Building unlock on the buyer's next turn (F10, F32).
- Game-over standings use each player's colour (F39).
- Message types named after built-in object properties get an answer; out-of-turn refusals say "Not your turn" (F34, F35, F31).

### Removed
- The lobby's "Special build" row, until the option returns in Phase 4.

## [1.0.0] - 2026-12-02

Phase 1: game-night safe. Phone checklist: [docs/verification/2026-12-phase-1.md](https://github.com/piyushd1/clubcatan/blob/main/docs/verification/2026-12-phase-1.md).

### Fixed
- A seat can't be taken over: each seat has its own reconnect secret (F01).
- Reconnecting after a Wi-Fi drop, a locked phone or an app switch keeps your seat, and slow reconnects retry instead of dropping you (F03, F11).
- 5-6 player games no longer freeze after the first End Turn: Special Building is hidden and off until its controls exist (F02, F29).
- A failed action never changes the game; a trade offer that can no longer be covered is withdrawn for everyone (F08).
- Roll, Confirm and End Turn are never hidden under the resource bar; tapping a number token selects its hex; stray taps before rolling no longer hide Roll (F23, F24, F40).

### Added
- Leaving asks first; leaving a lobby frees the seat and hands on host; a started game can be rejoined from the home screen (F04).
- A connection pill when the seat is unreachable, locked buttons while a request is in flight, and an End Turn that can't be double-tapped (U21, U37).
- Plain error banners on the home screen, offline-aware Create and Join, a watch offer for full games, and a prompt when an invite is for a different game (U22, U23, F21).
- The turn card shows this turn's roll and who rolled (U12).

## [0.1.0] - 2026-11-27

Phase 0: hosting and hygiene. First release at https://catan.piyushdev.com.

### Changed
- Hosting moved from the shut-down PartyKit platform to PartyServer on Cloudflare Workers and Durable Objects; games are saved after every move and survive server restarts.
- Pushing to `main` deploys to production through GitHub Actions; CI runs on every branch.

### Fixed
- 13 rules-engine holes that let a client act out of turn, claim free pieces or send negative amounts; every message is now validated.
