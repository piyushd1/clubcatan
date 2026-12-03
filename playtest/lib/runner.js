/**
 * Drives one full bot-vs-bot game against a running ClubCatan server and
 * records everything interesting: a transcript, rule/protocol findings,
 * invariant violations, and summary stats.
 *
 * The loop is fully serialized: one action in flight at a time, each bot
 * decides from its own per-player view (private hand, public board).
 */

import { BotClient, sleep } from './client.js';
import { Brain } from './brain.js';
import { checkInvariants } from './invariants.js';
import { roadConnectionViolation } from './oracle.js';

// Ack fields worth keeping in transcripts for post-hoc analysis.
const RESULT_FIELDS = {
  rollDice: (r) => ({ total: r?.roll?.total }),
  buyDevCard: (r) => ({ card: r?.card }),
  moveRobber: (r) => (r?.stolenInfo ? { stole: r.stolenInfo.resource } : {}),
};

const MUTATING = new Set([
  'startGame',
  'rollDice',
  'discardCards',
  'moveRobber',
  'placeSettlement',
  'placeRoad',
  'upgradeToCity',
  'buyDevCard',
  'playDevCard',
  'bankTrade',
  'proposeTrade',
  'respondToTrade',
  'cancelTrade',
  'endTurn',
  'endSpecialBuild',
]);

export async function runGame(cfg) {
  const {
    serverBase, // e.g. ws://127.0.0.1:8787
    room,
    players, // [{ name, strategy, seed }]
    isExtended = false,
    enableSpecialBuild = true,
    settings = undefined, // table rules (Phase 2.5); official when omitted
    maxActions = 6000,
    maxStallStreak = 40,
    gameDeadlineMs = 240_000,
    probeRate = 0.04,
    log = () => {},
  } = cfg;

  const url = `${serverBase}/parties/main/${room}`;
  const findings = [];
  const seenFindings = new Set();
  const transcript = [];
  const stats = {
    room,
    config: { players: players.map((p) => `${p.name}:${p.strategy}`), isExtended, enableSpecialBuild, ...(settings ? { settings } : {}) },
    actions: 0,
    rejections: 0,
    turns: 0,
    diceHistogram: {},
    probes: 0,
    probeFailures: 0,
    probeMisfires: 0, // rejected, but by a different guard than the one targeted
    rounds: 0,
    winnerStrategy: null,
    sbpActions: 0,
    findingOccurrences: {},
    tradesProposed: 0,
    tradesAccepted: 0,
    bankTrades: 0,
    devCardsBought: 0,
    winner: null,
    finalVP: null,
    aborted: null,
    durationMs: 0,
  };

  const addFinding = (severity, type, detail, snapshot = null) => {
    const key = `${type}|${detail}`.slice(0, 300);
    if (seenFindings.has(key)) return;
    seenFindings.add(key);
    // Keep the first 3 examples of each type per game; count the rest.
    stats.findingOccurrences[type] = (stats.findingOccurrences[type] || 0) + 1;
    if (stats.findingOccurrences[type] > 3) return;
    findings.push({ severity, type, detail, room, snapshot });
    log(`  [${severity}] ${type}: ${detail}`);
  };

  const bots = players.map((p, i) => ({
    spec: p,
    client: new BotClient(url, p.name),
    brain: new Brain(p.strategy, p.seed ?? i * 7919 + 17),
    playerId: null,
    index: -1, // seat index after startGame shuffle
  }));
  const spectator = new BotClient(url, 'spectator');

  const started = Date.now();
  try {
    await Promise.all([...bots.map((b) => b.client.ready), spectator.ready]);

    // ---------- lobby ----------
    const host = bots[0];
    const created = await host.client.call('createGame', {
      playerName: host.spec.name,
      isExtended,
      enableSpecialBuild,
      ...(settings ? { settings } : {}),
    });
    if (!created.ok) throw new Error(`createGame failed: ${created.error}`);
    host.playerId = created.result.playerId;

    for (const b of bots.slice(1)) {
      const joined = await b.client.call('joinGame', { playerName: b.spec.name });
      if (!joined.ok) throw new Error(`joinGame(${b.spec.name}) failed: ${joined.error}`);
      b.playerId = joined.result.playerId;
    }

    // Exercise shuffleBoard once before starting.
    const shuffled = await host.client.call('shuffleBoard');
    if (!shuffled.ok) addFinding('medium', 'shuffle-rejected', `host shuffleBoard failed: ${shuffled.error}`);

    const startRes = await host.client.call('startGame');
    if (!startRes.ok) throw new Error(`startGame failed: ${startRes.error}`);
    await Promise.all(bots.map((b) => b.client.waitForState(0)));

    // Spectator joins a running game and must get the masked view.
    const spec = await spectator.call('joinAsSpectator', { playerName: 'Watcher' });
    if (!spec.ok) addFinding('medium', 'spectator-join-failed', spec.error);

    // Map playerIds to seat order from any view.
    const seatOf = new Map();
    host.client.state.players.forEach((p, idx) => seatOf.set(p.id, idx));
    for (const b of bots) b.index = seatOf.get(b.playerId);
    const botBySeat = (idx) => bots.find((b) => b.index === idx);

    log(
      `  seats: ${host.client.state.players
        .map((p) => `${p.name}(${bots.find((b) => b.playerId === p.id)?.spec.strategy})`)
        .join(' → ')}`
    );

    // ---------- helpers ----------

    /** Execute one envelope from `bot`, wait for broadcast on success. */
    const act = async (bot, type, payload = {}, meta = {}) => {
      stats.actions++;
      const seqBefore = bots.map((b) => b.client.stateSeq);
      const pre = host.client.state;
      const res = await bot.client.call(type, payload);
      transcript.push({
        n: stats.actions,
        actor: bot.spec.name,
        type,
        payload,
        ok: res.ok,
        error: res.ok ? undefined : res.error,
        ...(res.ok && RESULT_FIELDS[type] ? { result: RESULT_FIELDS[type](res.result) } : {}),
        ...(pre?.specialBuildingPhase ? { sbp: true } : {}),
      });
      if (res.ok && pre?.specialBuildingPhase) stats.sbpActions++;
      if (res.ok && MUTATING.has(type)) {
        const synced = await Promise.all(bots.map((b, i) => b.client.waitForState(seqBefore[i])));
        if (synced.some((s) => !s)) {
          addFinding('high', 'missing-broadcast', `no gameState broadcast within 3s after successful ${type}`);
        }
        const post = bot.client.state;
        // Official rule: you can only win on your own turn. Points gained on
        // someone else's turn win when your turn starts, so the winner must
        // own the turn AFTER the action (an endTurn can start the winner's turn).
        const postOwnerId = post?.players?.[post.currentPlayerIndex]?.id;
        if (post?.phase === 'finished' && pre?.phase !== 'finished' && post.winner !== postOwnerId) {
          const winner = post.players.find((p) => p.id === post.winner)?.name;
          const owner = post.players.find((p) => p.id === postOwnerId)?.name;
          addFinding(
            'high',
            'win-off-turn',
            `${winner} won during ${owner}'s turn (${pre.specialBuildingPhase ? 'special build' : pre.turnPhase}), triggered by ${bot.spec.name}'s ${type}`,
            { tail: transcript.slice(-5) }
          );
        }
        if (type === 'placeRoad' && pre?.phase === 'playing' && post) {
          const why = roadConnectionViolation(post, payload.edgeKey, bot.index);
          if (why) addFinding('high', 'road-through-opponent-building', `${bot.spec.name}: ${why}`, { payload });
        }
        // Invariants on the actor's fresh view + the spectator's view.
        for (const view of [bot.client.state, spectator.state].filter(Boolean)) {
          for (const viol of checkInvariants(view)) {
            addFinding(viol.rule.includes('oracle') ? 'high' : 'critical', `invariant:${viol.rule}`, viol.detail, {
              after: type,
              payload,
              state: view,
            });
          }
        }
      }
      if (!res.ok) {
        stats.rejections++;
        if (String(res.error).startsWith('__timeout__')) {
          addFinding('critical', 'ack-timeout', `${type} never acked — server hung or crashed`);
        } else if (meta.expectLegal) {
          addFinding(
            'high',
            'desync-legal-rejected',
            `engine said ${type} ${JSON.stringify(payload)} is legal for ${bot.spec.name}, server rejected: ${res.error}`
          );
        }
      }
      return res;
    };

    /** Fire one well-formed-but-illegal probe; it must be rejected. */
    const probe = async (view) => {
      const current = botBySeat(view.currentPlayerIndex);
      const others = bots.filter((b) => b !== current);
      const other = others[Math.floor(Math.random() * others.length)];
      const occupied = Object.entries(view.vertices).find(([, vv]) => vv.building)?.[0];
      const discarding = new Set((view.discardingPlayers || []).map((d) => d.playerIndex));
      const nonDiscarder = bots.find((b) => !discarding.has(b.index));
      const inSbp = view.specialBuildingPhase;
      // [label, bot, type, payload, expected-error regex]; the regex checks the
      // probe was stopped by the guard it targets, not an earlier one.
      const candidates = [
        !inSbp && view.phase === 'playing' && ['out-of-turn rollDice', other, 'rollDice', {}, /Not your turn/],
        !inSbp && view.phase === 'playing' && ['out-of-turn endTurn', other, 'endTurn', {}, /Not your turn/],
        ['restart started game (host)', host, 'startGame', {}, /already started/],
        ['late shuffleBoard (host)', host, 'shuffleBoard', {}, /before game starts/],
        other !== host && ['non-host startGame', other, 'startGame', {}, /Only host/],
        view.turnPhase === 'robber' && ['robber to same hex', current, 'moveRobber', { hexKey: view.robber }, /different hex/],
        view.turnPhase === 'main' && !inSbp && [
          'bankTrade wrong ratio',
          current,
          'bankTrade',
          { giveResource: 'brick', giveAmount: 1, getResource: 'ore' },
          /ratio/,
        ],
        view.turnPhase !== 'discard' && ['discard outside discard phase', other, 'discardCards', { resources: { brick: 1 } }, /No discard in progress/],
        view.turnPhase === 'discard' && nonDiscarder && [
          'discard when not required',
          nonDiscarder,
          'discardCards',
          { resources: { brick: 1 } },
          /do not need to discard/,
        ],
        occupied && view.phase === 'playing' && view.turnPhase === 'main' && !inSbp && [
          'settle occupied vertex',
          current,
          'placeSettlement',
          { vertexKey: occupied },
          /occupied/,
        ],
        !view.tradeOffer && ['respond to no trade', other, 'respondToTrade', { accept: true }, /No trade offer/],
        view.phase === 'playing' && !inSbp && ['endSpecialBuild outside SBP', current, 'endSpecialBuild', {}, /Not in special building phase/],
        inSbp && [
          'endSpecialBuild out of slot',
          bots.find((b) => b.index !== view.specialBuildIndex),
          'endSpecialBuild',
          {},
          /Not your turn/,
        ],
        inSbp && ['bankTrade during SBP', botBySeat(view.specialBuildIndex), 'bankTrade', { giveResource: 'brick', giveAmount: 4, getResource: 'ore' }, /Not your turn|Cannot trade/],
      ].filter(Boolean);
      const [label, bot, type, payload, expect] = candidates[Math.floor(Math.random() * candidates.length)];
      stats.probes++;
      const res = await bot.client.call(type, payload);
      const misfire = !res.ok && expect && !expect.test(String(res.error));
      if (misfire) stats.probeMisfires++;
      transcript.push({ n: ++stats.actions, actor: bot.spec.name, probe: label, type, payload, ok: res.ok, error: res.error, ...(misfire ? { misfire: true } : {}) });
      if (res.ok) {
        stats.probeFailures++;
        addFinding('critical', 'illegal-action-accepted', `probe "${label}" was ACCEPTED: ${type} ${JSON.stringify(payload)}`, {
          state: view,
        });
      }
    };

    // ---------- main loop ----------

    let stallStreak = 0;
    let lastDigest = '';
    const deadline = started + gameDeadlineMs;

    while (stats.actions < maxActions) {
      const view = host.client.state;
      if (!view) {
        await sleep(20);
        continue;
      }
      if (view.phase === 'finished') break;
      if (Date.now() > deadline) {
        stats.aborted = 'deadline';
        addFinding('medium', 'game-deadline', `game exceeded ${gameDeadlineMs}ms`, { state: view });
        break;
      }

      // Stall detection: the public situation must change as actions succeed.
      const digest = JSON.stringify([
        view.phase,
        view.turnPhase,
        view.currentPlayerIndex,
        view.setupTurn,
        view.specialBuildIndex,
        view.discardingPlayers,
        view.tradeOffer?.responses ? Object.keys(view.tradeOffer.responses).length : null,
        view.freeRoads,
        stats.actions > 0 ? transcript[transcript.length - 1]?.ok : null,
        view.players.map((p) => [p.victoryPoints, typeof p.resources === 'number' ? p.resources : null]),
      ]);
      stallStreak = digest === lastDigest ? stallStreak + 1 : 0;
      lastDigest = digest;
      if (stallStreak > maxStallStreak) {
        stats.aborted = 'stall';
        addFinding(
          'critical',
          'stall',
          `no observable progress after ${maxStallStreak} consecutive decision cycles (phase=${view.phase}/${view.turnPhase})`,
          { state: view, tail: transcript.slice(-15) }
        );
        break;
      }

      if (Math.random() < probeRate && view.phase !== 'waiting') await probe(view);

      // ---- decide who must act, from that bot's own view ----

      if (view.phase === 'setup') {
        const bot = botBySeat(view.currentPlayerIndex);
        const bview = bot.client.state;
        if (!bview.setupTurn?.settlement) {
          const vKey = bot.brain.chooseSetupSettlement(bview, bot.playerId);
          if (!vKey) {
            addFinding('critical', 'no-legal-setup-settlement', `${bot.spec.name} found no legal setup spot`, { state: bview });
            stats.aborted = 'no-moves';
            break;
          }
          await act(bot, 'placeSettlement', { vertexKey: vKey }, { expectLegal: true });
        } else {
          const eKey = bot.brain.chooseSetupRoad(bview, bot.playerId);
          if (!eKey) {
            addFinding('critical', 'no-legal-setup-road', `${bot.spec.name} found no legal setup road`, { state: bview });
            stats.aborted = 'no-moves';
            break;
          }
          await act(bot, 'placeRoad', { edgeKey: eKey }, { expectLegal: true });
        }
        continue;
      }

      if (view.turnPhase === 'discard') {
        for (const d of view.discardingPlayers) {
          const bot = botBySeat(d.playerIndex);
          const discard = bot.brain.chooseDiscard(bot.client.state, d.cardsToDiscard);
          await act(bot, 'discardCards', { resources: discard }, { expectLegal: true });
        }
        continue;
      }

      if (view.turnPhase === 'robber') {
        const bot = botBySeat(view.currentPlayerIndex);
        const bview = bot.client.state;
        const hexKey = bot.brain.chooseRobberHex(bview);
        const q = await bot.client.call('getPlayersOnHex', { hexKey });
        transcript.push({ n: ++stats.actions, actor: bot.spec.name, type: 'getPlayersOnHex', payload: { hexKey }, ok: q.ok });
        const stealFrom = q.ok ? bot.brain.chooseSteal(q.result.players) : null;
        await act(bot, 'moveRobber', { hexKey, ...(stealFrom ? { stealFromPlayerId: stealFrom } : {}) }, { expectLegal: true });
        continue;
      }

      if (view.specialBuildingPhase) {
        const bot = botBySeat(view.specialBuildIndex);
        const action = bot.brain.specialBuildAction(bot.client.state, bot.playerId);
        if (action) {
          const res = await act(bot, action.type, action.payload, { expectLegal: true });
          if (res.ok && action.type === 'buyDevCard') stats.devCardsBought++;
          if (!res.ok) await act(bot, 'endSpecialBuild'); // don't loop on a rejection
        } else {
          await act(bot, 'endSpecialBuild');
        }
        continue;
      }

      if (view.turnPhase === 'roll') {
        const bot = botBySeat(view.currentPlayerIndex);
        const pre = bot.brain.preRollDevCard(bot.client.state);
        if (pre) {
          const res = await act(bot, 'playDevCard', pre);
          if (res.ok) continue; // now in robber phase
        }
        const rolled = await act(bot, 'rollDice', {}, { expectLegal: true });
        if (rolled.ok) {
          const total = rolled.result.roll.total;
          stats.diceHistogram[total] = (stats.diceHistogram[total] || 0) + 1;
        }
        continue;
      }

      if (view.turnPhase === 'main') {
        // A pending trade blocks the table: collect responses, then clean up.
        if (view.tradeOffer) {
          const proposerSeat = view.tradeOffer.from;
          let resolved = false;
          for (const bot of bots) {
            if (bot.index === proposerSeat) continue;
            const bview = bot.client.state;
            if (!bview.tradeOffer) {
              resolved = true;
              break;
            }
            if (bview.tradeOffer.responses?.[bot.playerId] === 'decline') continue;
            const accept = bot.brain.respondToTrade(bview);
            const res = await act(bot, 'respondToTrade', { accept });
            if (res.ok && accept) {
              stats.tradesAccepted++;
              resolved = true;
              break;
            }
            if (!res.ok && accept) await act(bot, 'respondToTrade', { accept: false });
          }
          // Everyone has answered; if the offer still stands, proposer cancels.
          const after = host.client.state;
          if (!resolved && after.tradeOffer) {
            const proposer = botBySeat(proposerSeat);
            const c = await act(proposer, 'cancelTrade');
            if (!c.ok && host.client.state.tradeOffer) {
              addFinding('high', 'trade-stuck', `tradeOffer could not be cleared: ${c.error}`, { state: after });
            }
          }
          continue;
        }

        const bot = botBySeat(view.currentPlayerIndex);
        bot.brain.resetTurnMemory(`${stats.turns}:${view.currentPlayerIndex}`);
        const action = bot.brain.mainAction(bot.client.state, bot.playerId);
        if (!action) {
          const res = await act(bot, 'endTurn', {}, { expectLegal: true });
          if (res.ok) stats.turns++;
          continue;
        }
        const expectLegal = !['proposeTrade', 'buyDevCard', 'playDevCard'].includes(action.type);
        const res = await act(bot, action.type, action.payload, { expectLegal });
        if (res.ok) {
          if (action.type === 'bankTrade') stats.bankTrades++;
          if (action.type === 'proposeTrade') stats.tradesProposed++;
          if (action.type === 'buyDevCard') stats.devCardsBought++;
        } else if (!expectLegal) {
          // soft rejection (deck empty, etc.) — fine, next loop tries again,
          // but record systematic ones via the stall detector.
        }
        continue;
      }

      // Unknown situation — should be unreachable.
      addFinding('critical', 'unhandled-state', `phase=${view.phase} turnPhase=${view.turnPhase}`, { state: view });
      stats.aborted = 'unhandled-state';
      break;
    }

    if (stats.actions >= maxActions && !stats.aborted && host.client.state?.phase !== 'finished') {
      stats.aborted = 'max-actions';
      addFinding('high', 'game-never-ended', `no winner after ${maxActions} actions`, {
        vps: host.client.state?.players.map((p) => `${p.name}:${p.victoryPoints}`),
      });
    }

    // ---------- post-game checks ----------
    const final = host.client.state;
    if (final?.phase === 'finished') {
      stats.winner = final.players.find((p) => p.id === final.winner)?.name ?? final.winner;
      stats.winnerStrategy = bots.find((b) => b.playerId === final.winner)?.spec.strategy ?? null;
      stats.turns++; // count the winning turn, which never reached endTurn
      stats.finalVP = Object.fromEntries(final.players.map((p) => [p.name, p.victoryPoints]));
      for (const viol of checkInvariants(final)) {
        addFinding(viol.rule.includes('oracle') ? 'high' : 'critical', `invariant:${viol.rule}`, `(final) ${viol.detail}`, { state: final });
      }
      // Post-game: hands become public; views must reveal objects, not counts.
      const anyMasked = final.players.some((p) => typeof p.resources === 'number');
      if (anyMasked) addFinding('medium', 'no-postgame-reveal', 'resources still masked after game end');
      // A finished game must reject further actions.
      const after = await botBySeat(final.currentPlayerIndex).client.call('rollDice');
      if (after.ok) addFinding('critical', 'action-after-finish', 'rollDice accepted after game finished');
    }
  } catch (err) {
    stats.aborted = stats.aborted || 'exception';
    addFinding('critical', 'harness-exception', `${err?.message}\n${err?.stack?.split('\n').slice(0, 4).join('\n')}`);
  } finally {
    stats.durationMs = Date.now() - started;
    stats.rounds = +(stats.turns / players.length).toFixed(1);
    for (const b of bots) b.client.close();
    spectator.close();
  }

  return { stats, findings, transcript };
}
