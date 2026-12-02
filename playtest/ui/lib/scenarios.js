/**
 * Mobile UI scenarios. The browser seat is played only through the PWA —
 * taps on the rendered board, buttons, dialogs — like a person holding a
 * phone. Bots fill the other seats. Every distinct screen is captured
 * (screenshot + audits) once per device, and any moment where the player owes
 * an action but the UI offers no way to take it is recorded as a dead end.
 */

import * as GL from '../../../shared/gameLogic.js';
import { isVertexOnEdge } from '../../../client/src/lib/hex-math.js';
import { Brain } from '../../lib/brain.js';
import { sleep } from '../../lib/client.js';
import { Table } from './table.js';
import { tapVertex, tapEdge, tapHex } from './board.js';

const UI_NAME = 'Tess';
const roomCode = () => 'UI' + Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'Q');

const btn = (page, name) => page.getByRole('button', { name, exact: false });

async function visible(locator, timeout = 3000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}

async function toastText(page) {
  return page
    .evaluate(() =>
      [...document.querySelectorAll('div')]
        .filter((d) => d.className.toString().includes('z-[60]'))
        .map((d) => d.innerText.trim())
        .filter(Boolean)
        .join(' | ')
    )
    .catch(() => '');
}

async function readSession(page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('clubcatan:session') || 'null');
    } catch {
      return null;
    }
  });
}

async function waitFor(pred, timeoutMs = 6000, stepMs = 60) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await sleep(stepMs);
  }
  return pred();
}

/** Record a moment where the player must act but cannot, with evidence. */
async function deadEnd(s, rule, obligation, detail) {
  const shot = await s.evidence(`DEADEND-${obligation}`);
  s.finding('critical', rule, `${detail} [toast: ${(await toastText(s.page)) || 'none'}]`, obligation, { screenshot: shot });
}

/**
 * Banners that sit on top of the game (the iOS "Add to Home Screen" hint).
 * The first time one covers something, capture it as evidence; then dismiss
 * it the way a person eventually would, so the scenario can continue.
 */
async function clearOverlays(s, context) {
  const hint = s.page.locator('[aria-labelledby="pwa-install-title"]');
  if (!(await hint.isVisible().catch(() => false))) return;
  if (!s.captured.has(`install-hint-over-${context}`)) {
    const entry = await s.capture(`install-hint-over-${context}`, { note: 'iOS Add-to-Home-Screen hint is showing' });
    const covered = (entry?.audit?.primary || []).filter((p) => p.occludedBy).map((p) => p.label);
    const box = await hint.boundingBox();
    s.finding(
      covered.length ? 'high' : 'medium',
      'install-hint-covers-ui',
      `the Add-to-Home-Screen hint (${Math.round(box?.height ?? 0)}px tall, pinned to the bottom) covers ${covered.length ? covered.join(', ') : 'the bottom of the screen'} on the ${context} screen until dismissed`,
      context,
      { screenshot: entry?.screenshot }
    );
  }
  await hint.getByRole('button', { name: 'Dismiss' }).tap({ timeout: 3000 }).catch(() => {});
  await sleep(300);
}

/** Tap that reports, instead of crashing, when something sits on top of the target. */
async function safeTap(s, locator, obligation) {
  try {
    await locator.tap({ timeout: 5000 });
    return true;
  } catch (err) {
    const msg = String(err?.message || err);
    const blocker = /<([^>]+)>[^<]*intercepts pointer events/.exec(msg)?.[1]?.slice(0, 140);
    const shot = await s.evidence(`TAP-BLOCKED-${obligation}`);
    s.finding('high', blocker ? 'tap-intercepted' : 'tap-failed', blocker ? `tap for "${obligation}" landed on <${blocker}> instead` : msg.split('\n')[0].slice(0, 200), obligation, { screenshot: shot });
    return false;
  }
}

/** Tap a button the player needs; record a dead end if it never appears. */
async function tapRequired(s, name, obligation) {
  await clearOverlays(s, obligation);
  const loc = btn(s.page, name);
  if (!(await visible(loc, 4000))) {
    await deadEnd(s, 'missing-control', obligation, `player must "${obligation}" but no "${name}" button is visible`);
    return false;
  }
  if (await loc.first().isDisabled()) {
    await deadEnd(s, 'control-disabled', obligation, `"${name}" is visible but disabled while the player must "${obligation}"`);
    return false;
  }
  return safeTap(s, loc.first(), obligation);
}

// ---------------------------------------------------------------------------
// First run: landing, create, join forms (no server actions)
// ---------------------------------------------------------------------------

export async function firstRun(s) {
  const page = s.page;
  await page.goto('/');
  await visible(btn(page, 'Plan an Expedition'), 10000);
  await sleep(1200);
  await s.capture('landing');
  await btn(page, 'Plan an Expedition').first().tap();
  await s.capture('create-form');
  await clearOverlays(s, 'create-form');
  await page.getByRole('button', { name: /5-6 player board/ }).tap();
  await s.capture('create-form-extended');
  await page.getByRole('button', { name: 'Back' }).tap();
  await btn(page, 'Join One').first().tap();
  await s.capture('join-form');
}

// ---------------------------------------------------------------------------
// Host a game from the UI and play it with bots
// ---------------------------------------------------------------------------

async function createRoomViaUi(s, { extended = false, specialBuild = false } = {}) {
  const page = s.page;
  await page.goto('/');
  await visible(btn(page, 'Plan an Expedition'), 10000);
  await sleep(1200); // the install hint appears shortly after load on iOS
  await clearOverlays(s, 'landing');
  await btn(page, 'Plan an Expedition').first().tap();
  await page.getByPlaceholder('Name or nickname').fill(UI_NAME);
  if (extended) await page.getByRole('button', { name: /5-6 player board/ }).tap();
  if (specialBuild) await page.getByRole('button', { name: /Special Building phase/ }).tap();
  if (!(await tapRequired(s, 'Start Planning', 'create'))) return null;
  if (!(await visible(page.getByText('Share to Invite'), 10000))) {
    await deadEnd(s, 'create-failed', 'create', 'lobby never appeared after Start Planning');
    return null;
  }
  return readSession(page);
}

export async function hostGame(s, { serverBase, bots = 3, extended = false, specialBuild = false, maxRounds, spectatorCheck = true, log }) {
  const page = s.page;
  const session = await createRoomViaUi(s, { extended, specialBuild });
  if (!session) return;
  await s.capture(extended ? 'lobby-host-alone-extended' : 'lobby-host-alone');

  const table = new Table(serverBase, session.roomCode, log);
  table.uiPlayerId = session.playerId;
  try {
    await table.addBots(bots);
    await visible(page.getByText(table.bots.at(-1).name), 5000);
    await s.capture(extended ? 'lobby-host-full-extended' : 'lobby-host-full');

    // Copy Link: must put a working invite URL on the clipboard.
    await tapRequired(s, 'Copy Link', 'lobby-copy-link');
    await sleep(400);
    if (s.device.engine === 'chromium') {
      const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => '')).catch(() => '');
      if (!clip.includes(`room=${session.roomCode}`)) {
        s.finding('high', 'copy-link-broken', `clipboard after Copy Link: "${clip.slice(0, 80)}"`, 'lobby');
      }
    }
    await s.capture('lobby-after-copy-link');

    if (!(await tapRequired(s, 'Start Expedition', 'lobby-start'))) return;
    const started = await waitFor(() => table.view?.phase === 'setup', 8000);
    if (!started) {
      await deadEnd(s, 'start-failed', 'start', 'game did not start after Start Expedition');
      return;
    }
    if (spectatorCheck) await spectatorFlow(s, session.roomCode);
    const outcome = await playGame(s, table, { maxRounds });
    if (outcome !== 'stuck') await leaveFlow(s);
  } finally {
    table.close();
  }
}

/** A late arrival opens the invite link after the game started. */
async function spectatorFlow(s, code) {
  const ctx = await s.browser.newContext({ ...s.device.descriptor, baseURL: s.baseUrl });
  const page = await ctx.newPage();
  const saved = s.page;
  s.page = page; // capture() works on s.page
  try {
    await page.goto(`/?room=${code}`);
    await page.getByPlaceholder('Name or nickname').fill('Late Larry');
    await sleep(1200);
    await clearOverlays(s, 'late-join');
    await page.getByRole('button', { name: /^Join/ }).last().tap();
    if (await visible(page.getByText(/already started/i), 6000)) {
      await s.capture('spectate-prompt');
      const watch = page.getByRole('button', { name: /Watch as/ });
      if (await visible(watch, 2000)) {
        await watch.first().tap();
        if (await visible(page.getByText(/Spectating/i), 6000)) await s.capture('spectator-board');
        else s.finding('high', 'spectator-board-missing', 'tapped Watch but never reached the spectator board', 'spectate');
      }
    } else {
      const onLanding = await visible(btn(page, 'Plan an Expedition'), 500);
      const formError = await page.locator('p.text-secondary').first().innerText().catch(() => '');
      const shot = await s.evidence('late-join-rejected');
      s.finding(
        'high',
        'late-arrival-cannot-spectate',
        `opening the invite after the game started gave no spectate option; ${onLanding ? 'player was dropped on the landing page' : 'player stayed on the join form'}` +
          ` [form error: ${formError || 'none'}; toast: ${(await toastText(page)) || 'none'}]`,
        'spectate',
        { screenshot: shot }
      );
    }
  } finally {
    s.page = saved;
    await ctx.close();
  }
}

async function playGame(s, table, { maxRounds }) {
  const page = s.page;
  const brain = new Brain('builder', 4242);
  let rolls = 0;
  let reconnectTested = false;
  let panelsTested = false;
  let mainTurns = 0;
  let idleSince = Date.now();
  const deadline = Date.now() + 8 * 60 * 1000;
  const fails = {};
  const failed = (ob) => (fails[ob] = (fails[ob] || 0) + 1) >= 2;

  for (let guard = 0; guard < 2000; guard++) {
    if (Date.now() > deadline) {
      s.finding('low', 'scenario-time-limit', 'game scenario hit its 8-minute limit', 'none');
      return 'time-limit';
    }
    const v = table.view;
    if (v?.phase === 'playing' && v.currentPlayerIndex !== table.uiIndex && !s.captured.has('board-other-player-turn')) {
      await s.capture('board-other-player-turn');
    }
    const ob = await table.runBotsUntilUi({ timeoutMs: 12000 });
    if (!ob) {
      if (Date.now() - idleSince > 20000) {
        await deadEnd(s, 'table-stalled', 'none', `no one could act for 20s (phase=${table.view?.phase}/${table.view?.turnPhase})`);
        return 'stuck';
      }
      continue;
    }
    idleSince = Date.now();
    const seq = table.seq;

    if (ob === 'game-over') {
      await visible(page.getByText(/Back to Landing/), 6000);
      await s.capture('game-over');
      return 'finished';
    }

    if (ob === 'setup') {
      if (!(await setupTurn(s, table, brain)) && failed('setup')) return 'stuck';
      continue;
    }

    if (ob === 'roll') {
      if (rolls >= maxRounds) return 'round-limit';
      rolls++;
      await s.capture('turn-roll-mine');
      if (!(await tapRequired(s, 'Roll the Dice', 'roll'))) return 'stuck';
      if (!(await table.waitForChange(seq, 5000))) {
        await deadEnd(s, 'ui-action-no-effect', 'roll', 'tapped Roll the Dice but the server state never changed');
        return 'stuck';
      }
      await sleep(250);
      if (table.view?.diceRoll?.total === 7) await s.capture('rolled-seven');
      continue;
    }

    if (ob === 'main') {
      mainTurns++;
      await s.capture('turn-main-mine');
      if (!panelsTested) {
        panelsTested = true;
        await panelTour(s);
      }
      if (!reconnectTested && mainTurns >= 2) {
        reconnectTested = true;
        const ok = await reconnectCheck(s, table);
        if (!ok) continue; // page reloaded; re-evaluate obligations
        continue; // reconnectCheck already ended the turn
      }
      if (!(await tapRequired(s, 'End Turn', 'end-turn'))) return 'stuck';
      if (!(await table.waitForChange(seq, 5000))) {
        await deadEnd(s, 'ui-action-no-effect', 'end-turn', 'tapped End Turn but the server state never changed');
        return 'stuck';
      }
      continue;
    }

    if (ob === 'robber') {
      if (!(await robberTurn(s, table, brain)) && failed('robber')) return 'stuck';
      continue;
    }

    if (ob === 'discard') {
      if (!(await discardTurn(s, table)) && failed('discard')) return 'stuck';
      continue;
    }

    if (ob === 'trade-response') {
      if (!(await tradeResponse(s, table)) && failed('trade')) return 'stuck';
      continue;
    }

    if (ob === 'sbp-slot') {
      await sleep(1500);
      await s.capture('special-build-my-slot', { note: 'Player holds the Special Building slot and must build or pass' });
      const anyAction = await visible(page.getByRole('button', { name: /Pass|Done|End|Skip|Finish/i }), 2500);
      if (!anyAction) {
        await deadEnd(s, 'no-control-for-special-build', 'sbp-slot', 'it is this player’s Special Building slot, but the UI offers no Build/Pass control; the game cannot continue');
        return 'stuck';
      }
      continue;
    }
  }
  return 'guard';
}

async function setupTurn(s, table, brain) {
  const page = s.page;
  const uv = table.uiView();
  const ui = table.uiIndex;
  const vKey = brain.chooseSetupSettlement(uv, table.uiPlayerId);
  // Legal road for that vertex: simulate the settlement, ask the engine.
  const sim = structuredClone(uv);
  sim.setupTurn = { settlement: vKey, road: null };
  sim.vertices[vKey] = { building: 'settlement', owner: ui };
  const eKey = Object.keys(sim.edges).find((e) => isVertexOnEdge(vKey, e) && GL.canPlaceRoad(sim, table.uiPlayerId, e).valid);
  const myRoads = () => Object.values(table.view.edges).filter((e) => e.road && e.owner === ui).length;
  const before = myRoads();

  // The bots' view can be a beat ahead of the phone's: wait until the UI itself
  // says it's this player's turn (board taps are ignored before that).
  if (!(await visible(page.getByText(/Tap a vertex|Settlement placed/), 6000))) {
    await deadEnd(s, 'turn-not-shown', 'setup', 'server says it is this player’s setup turn but the UI never showed the placement prompt');
    return false;
  }
  await s.capture('setup-my-turn-empty');
  await clearOverlays(s, 'setup');
  await tapVertex(page, vKey);
  await s.capture('setup-vertex-picked');
  await tapEdge(page, eKey);
  await s.capture('setup-ready-to-confirm');

  const confirm = btn(page, 'Confirm');
  if (!(await visible(confirm, 2000)) || (await confirm.first().isDisabled())) {
    // Precise centre taps failed to register: targets overlap or are too small.
    s.finding('high', 'board-tap-missed', `exact taps on ${vKey} + ${eKey} did not produce an enabled Confirm`, 'setup', {
      screenshot: await s.evidence('setup-tap-missed'),
    });
    await tapVertex(page, vKey);
    await tapEdge(page, eKey);
  }
  if (!(await tapRequired(s, 'Confirm', 'setup-confirm'))) return false;
  const ok = await waitFor(() => myRoads() > before, 6000);
  if (!ok) {
    await deadEnd(s, 'setup-confirm-failed', 'setup', `Confirm did not place settlement ${vKey} + road ${eKey}`);
  }
  return ok;
}

async function robberTurn(s, table, brain) {
  const page = s.page;
  const uv = table.uiView();
  const hKey = brain.chooseRobberHex(uv);
  await s.capture('robber-mine');
  const before = table.view.robber;
  // Most people tap the number in the middle of the hex.
  await tapHex(page, hKey, 'token');
  const chooser = page.getByText('Steal from whom?');
  let moved = await waitFor(() => table.view.robber !== before, 1500);
  let chooserShown = !moved && (await visible(chooser, 500));
  if (!moved && !chooserShown) {
    s.finding('medium', 'robber-token-tap-ignored', `tapping the number token on hex ${hKey} did nothing; tapping the open terrain works`, 'robber', {
      screenshot: await s.evidence('robber-token-tap-ignored'),
    });
    await tapHex(page, hKey, 'body');
    moved = await waitFor(() => table.view.robber !== before, 1500);
    chooserShown = !moved && (await visible(chooser, 1500));
  }
  if (chooserShown) {
    await s.capture('steal-chooser');
    const names = (await page.getByRole('button').allInnerTexts()).map((t) => t.trim());
    const victim = table.view.players.find((p) => names.includes(p.name) && p.id !== table.uiPlayerId);
    if (victim) await safeTap(s, page.getByRole('button', { name: victim.name, exact: true }).first(), 'steal-pick');
    else await safeTap(s, btn(page, 'Steal nothing').first(), 'steal-nothing');
    moved = await waitFor(() => table.view.robber !== before, 4000);
  }
  if (!moved) await deadEnd(s, 'robber-move-failed', 'robber', `could not move the robber to ${hKey} through the UI`);
  else {
    await sleep(300);
    await s.capture('after-robber-move');
  }
  return moved;
}

async function discardTurn(s, table) {
  const page = s.page;
  const ui = table.uiIndex;
  const more = page.getByRole('button', { name: /^More / });
  if (!(await visible(more, 4000))) {
    await deadEnd(s, 'missing-control', 'discard', 'player must discard but no discard dialog appeared');
    return false;
  }
  await s.capture('discard-dialog');
  const confirm = page.getByRole('button', { name: 'Confirm' });
  for (let i = 0; i < 40; i++) {
    if (!(await confirm.last().isDisabled())) break;
    const n = await more.count();
    for (let k = 0; k < n; k++) {
      const b = more.nth((i + k) % n);
      if (!(await b.isDisabled())) {
        await b.tap();
        break;
      }
    }
  }
  await s.capture('discard-dialog-ready');
  if (!(await safeTap(s, confirm.last(), 'discard-confirm'))) return false;
  const done = await waitFor(() => !table.view.discardingPlayers?.some((d) => d.playerIndex === ui), 5000);
  if (!done) await deadEnd(s, 'discard-failed', 'discard', 'discard dialog Confirm did not complete the discard');
  return done;
}

async function tradeResponse(s, table) {
  const page = s.page;
  const decline = btn(page, 'Decline');
  if (!(await visible(decline, 4000))) {
    await deadEnd(s, 'missing-control', 'trade-response', 'a trade offer is open for this player but no Accept/Decline is shown');
    return false;
  }
  await s.capture('incoming-trade-offer');
  if (!(await safeTap(s, decline.first(), 'trade-decline'))) return false;
  return waitFor(() => !table.view.tradeOffer || table.view.tradeOffer.responses?.[table.uiPlayerId], 4000);
}

/** Open every bottom-nav panel once during the player's main phase. */
async function panelTour(s) {
  const page = s.page;
  const nav = page.getByRole('navigation', { name: 'Main' });
  const close = async () => {
    const x = page.getByRole('button', { name: 'Close' });
    if (await visible(x, 800)) await safeTap(s, x.first(), 'close-panel');
    else await safeTap(s, nav.getByRole('button', { name: 'Board' }), 'close-panel');
    await sleep(200);
  };
  for (const [tab, state] of [
    ['Trade', 'panel-trade-bank'],
    ['Cards', 'panel-dev-cards'],
    ['Status', 'panel-status'],
  ]) {
    const t = nav.getByRole('button', { name: tab });
    if (!(await visible(t, 1500))) {
      s.finding('medium', 'nav-tab-missing', `bottom nav has no "${tab}" tab`, 'main');
      continue;
    }
    if (!(await safeTap(s, t, `open-${tab}`))) continue;
    await s.capture(state);
    if (tab === 'Trade') {
      const players = page.getByRole('tab', { name: 'With Players' });
      if (await visible(players, 1000)) {
        await players.first().tap();
        await s.capture('panel-trade-players');
      }
    }
    await close();
  }
}

/**
 * Drop the game socket the way a phone does when it sleeps or changes
 * network, let the client reconnect, then try to end the turn.
 */
async function reconnectCheck(s, table) {
  const page = s.page;
  const seq = table.seq;
  await s.dropSocket();
  await sleep(600);
  await s.capture('network-drop-immediate', { note: 'Socket just dropped: is there any offline indicator?' });
  await sleep(4500); // partysocket reconnect backoff
  await s.capture('network-drop-reconnected', { note: '~5s after the drop' });
  const tapped = await tapRequired(s, 'End Turn', 'end-turn-after-reconnect');
  if (tapped && (await table.waitForChange(seq, 6000))) return true;
  await deadEnd(
    s,
    'reconnect-leaves-seat-unbound',
    'end-turn-after-reconnect',
    'after the socket reconnected on its own, End Turn had no effect — the new socket was never re-bound to the seat'
  );
  await page.reload();
  await sleep(3000);
  await s.capture('after-manual-reload', { force: true });
  return false;
}

async function leaveFlow(s) {
  const page = s.page;
  // After game over the overlay owns the screen; leaving is "Back to Landing".
  if (await visible(page.getByText(/Back to Landing/i), 500)) return;
  const leave = page.getByRole('button', { name: 'Leave', exact: true });
  if (!(await visible(leave, 2000))) return;
  await clearOverlays(s, 'leave');
  if (!(await safeTap(s, leave.first(), 'leave'))) return;
  await sleep(800);
  if (await visible(btn(page, 'Plan an Expedition'), 1500)) {
    s.finding('high', 'leave-without-confirmation', 'one tap on the header back arrow left the game and cleared the seat with no confirmation', 'leave', {
      screenshot: await s.evidence('after-leave'),
    });
  } else {
    await s.capture('leave-confirmation');
  }
}

// ---------------------------------------------------------------------------
// Join through an invite link as a guest; then try a second invite link
// ---------------------------------------------------------------------------

export async function inviteJoin(s, { serverBase, log }) {
  const page = s.page;
  const code = roomCode();
  const table = new Table(serverBase, code, log);
  const table2 = new Table(serverBase, roomCode(), log);
  try {
    await table.addBots(2, { host: true });
    await page.goto(`/?room=${code}`);
    await visible(page.getByPlaceholder('Name or nickname'), 8000);
    await s.capture('join-form-from-invite');
    await page.getByPlaceholder('Name or nickname').fill(UI_NAME);
    await sleep(1200);
    await clearOverlays(s, 'join');
    await page.getByRole('button', { name: /^Join/ }).last().tap();
    if (!(await visible(page.getByText(/Waiting for the host/), 8000))) {
      await deadEnd(s, 'join-failed', 'join', 'guest never reached the lobby');
      return;
    }
    await s.capture('lobby-guest');
    const sess = await readSession(page);
    table.uiPlayerId = sess.playerId;
    await table.startAsHostBot();
    // 3 of 4 seats taken: a late arrival should be offered spectating.
    await spectatorFlow(s, code);
    await playGame(s, table, { maxRounds: 2 });

    // A second invite while the old session is still stored.
    await table2.addBots(1, { host: true });
    await page.goto(`/?room=${table2.room}`);
    await sleep(2500);
    const stillOld = await page.getByText(code).first().isVisible().catch(() => false);
    const joinShown = await page.getByPlaceholder('XXXXXX').isVisible().catch(() => false);
    const prefilled = joinShown ? await page.getByPlaceholder('XXXXXX').inputValue() : '';
    if (stillOld || prefilled !== table2.room) {
      s.finding('medium', 'invite-link-ignored-with-old-session', `opening an invite for ${table2.room} ${stillOld ? `stayed in old room ${code}` : `showed join code "${prefilled}"`}`, 'second-invite', {
        screenshot: await s.evidence('second-invite'),
      });
    }
  } finally {
    table.close();
    table2.close();
  }
}

// ---------------------------------------------------------------------------
// 5-6 player game with Special Building on
// ---------------------------------------------------------------------------

export async function specialBuild(s, opts) {
  return hostGame(s, { ...opts, bots: 4, extended: true, specialBuild: true, spectatorCheck: false, maxRounds: 6 });
}
