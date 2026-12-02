/**
 * A game table: bot seats over WebSocket plus one seat played through the
 * real PWA in a browser. The table tells the UI driver what the browser seat
 * owes (roll, discard, respond to a trade, ...) and plays every bot obligation
 * itself.
 */

import { BotClient, sleep } from '../../lib/client.js';
import { Brain } from '../../lib/brain.js';

const BOT_NAMES = ['Bram', 'Cora', 'Dax', 'Esme', 'Finn'];
const STRATS = ['builder', 'trader', 'aggro', 'builder', 'trader'];

export class Table {
  constructor(serverBase, room, log = () => {}) {
    this.url = `${serverBase}/parties/main/${room}`;
    this.room = room;
    this.log = log;
    this.bots = [];
    this.uiPlayerId = null;
    this.pendingUiTradeSince = null;
  }

  async addBots(n, { host = false, hostOptions = {} } = {}) {
    for (let i = 0; i < n; i++) {
      const k = this.bots.length;
      const bot = {
        name: BOT_NAMES[k],
        client: new BotClient(this.url, BOT_NAMES[k]),
        brain: new Brain(STRATS[k], 1000 + k * 37),
        playerId: null,
      };
      await bot.client.ready;
      const isHost = host && k === 0;
      const res = isHost
        ? await bot.client.call('createGame', { playerName: bot.name, ...hostOptions })
        : await bot.client.call('joinGame', { playerName: bot.name });
      if (!res.ok) throw new Error(`${bot.name} ${isHost ? 'createGame' : 'joinGame'}: ${res.error}`);
      bot.playerId = res.result.playerId;
      this.bots.push(bot);
    }
  }

  async startAsHostBot() {
    const res = await this.bots[0].client.call('startGame');
    if (!res.ok) throw new Error(`startGame: ${res.error}`);
    await this.bots[0].client.waitForState(0);
  }

  /** Latest public state (bot 0's view; other hands are masked). */
  get view() {
    return this.bots[0]?.client.state ?? null;
  }

  get seq() {
    return this.bots[0]?.client.stateSeq ?? 0;
  }

  indexOf(playerId) {
    return this.view?.players.findIndex((p) => p.id === playerId) ?? -1;
  }

  get uiIndex() {
    return this.uiPlayerId ? this.indexOf(this.uiPlayerId) : -1;
  }

  /** The public view re-centred on the UI seat, for Brain decisions. */
  uiView() {
    const v = this.view;
    return v ? { ...v, myIndex: this.uiIndex } : null;
  }

  botAt(idx) {
    const id = this.view?.players[idx]?.id;
    return this.bots.find((b) => b.playerId === id) ?? null;
  }

  async waitForChange(seqBefore, timeoutMs = 4000) {
    return this.bots[0].client.waitForState(seqBefore, timeoutMs);
  }

  /** What the browser seat must do right now, from public state. */
  uiObligation() {
    const v = this.view;
    const ui = this.uiIndex;
    if (!v || ui < 0) return null;
    if (v.phase === 'finished') return 'game-over';
    if (v.phase === 'waiting') return null;
    if (v.tradeOffer && v.tradeOffer.from !== ui && !v.tradeOffer.responses?.[this.uiPlayerId]) return 'trade-response';
    if (v.phase === 'setup') return v.currentPlayerIndex === ui ? 'setup' : null;
    if (v.turnPhase === 'discard') return v.discardingPlayers.some((d) => d.playerIndex === ui) ? 'discard' : null;
    if (v.specialBuildingPhase) return v.specialBuildIndex === ui ? 'sbp-slot' : null;
    if (v.currentPlayerIndex !== ui) return null;
    if (v.turnPhase === 'robber') return 'robber';
    if (v.turnPhase === 'roll') return 'roll';
    if (v.turnPhase === 'main') return v.tradeOffer?.from === ui ? 'own-trade-open' : 'main';
    return null;
  }

  async act(bot, type, payload = {}) {
    const before = this.seq;
    const res = await bot.client.call(type, payload);
    if (res.ok) await this.waitForChange(before, 2000);
    return res;
  }

  /**
   * Perform one bot obligation if any exists. Returns true if a bot acted,
   * false if the table is waiting on the browser seat (or nothing to do).
   */
  async stepBots() {
    const v = this.view;
    if (!v || v.phase === 'finished' || v.phase === 'waiting') return false;
    const ui = this.uiIndex;

    // Open trade offers: bots answer; a bot proposer cancels if the UI never answers.
    if (v.tradeOffer) {
      for (const bot of this.bots) {
        const idx = this.indexOf(bot.playerId);
        if (idx === v.tradeOffer.from) continue;
        if (bot.client.state?.tradeOffer?.responses?.[bot.playerId]) continue;
        const accept = bot.brain.respondToTrade(bot.client.state);
        const r = await this.act(bot, 'respondToTrade', { accept });
        if (!r.ok && accept) await this.act(bot, 'respondToTrade', { accept: false });
        return true;
      }
      const proposer = this.botAt(v.tradeOffer.from);
      if (proposer && this.view?.tradeOffer) {
        this.pendingUiTradeSince ??= Date.now();
        if (Date.now() - this.pendingUiTradeSince > 6000) {
          this.pendingUiTradeSince = null;
          await this.act(proposer, 'cancelTrade');
          return true;
        }
      }
      return false;
    }
    this.pendingUiTradeSince = null;

    if (v.phase === 'setup') {
      if (v.currentPlayerIndex === ui) return false;
      const bot = this.botAt(v.currentPlayerIndex);
      const bv = bot.client.state;
      if (!bv.setupTurn?.settlement) {
        await this.act(bot, 'placeSettlement', { vertexKey: bot.brain.chooseSetupSettlement(bv, bot.playerId) });
      } else {
        await this.act(bot, 'placeRoad', { edgeKey: bot.brain.chooseSetupRoad(bv, bot.playerId) });
      }
      return true;
    }

    if (v.turnPhase === 'discard') {
      for (const d of v.discardingPlayers) {
        if (d.playerIndex === ui) continue;
        const bot = this.botAt(d.playerIndex);
        await this.act(bot, 'discardCards', { resources: bot.brain.chooseDiscard(bot.client.state, d.cardsToDiscard) });
        return true;
      }
      return false;
    }

    if (v.specialBuildingPhase) {
      if (v.specialBuildIndex === ui) return false;
      const bot = this.botAt(v.specialBuildIndex);
      const action = bot.brain.specialBuildAction(bot.client.state, bot.playerId);
      const r = action ? await this.act(bot, action.type, action.payload) : { ok: false };
      if (!action || !r.ok) await this.act(bot, 'endSpecialBuild');
      return true;
    }

    if (v.currentPlayerIndex === ui) return false;
    const bot = this.botAt(v.currentPlayerIndex);
    const bv = bot.client.state;
    if (v.turnPhase === 'robber') {
      const hexKey = bot.brain.chooseRobberHex(bv);
      const q = await bot.client.call('getPlayersOnHex', { hexKey });
      const steal = q.ok ? bot.brain.chooseSteal(q.result.players) : null;
      await this.act(bot, 'moveRobber', { hexKey, ...(steal ? { stealFromPlayerId: steal } : {}) });
      return true;
    }
    if (v.turnPhase === 'roll') {
      const pre = bot.brain.preRollDevCard(bv);
      if (pre && (await this.act(bot, 'playDevCard', pre)).ok) return true;
      await this.act(bot, 'rollDice');
      return true;
    }
    if (v.turnPhase === 'main') {
      bot.brain.resetTurnMemory(`turn-${this.turnCounter ?? 0}`);
      const action = bot.brain.mainAction(bv, bot.playerId);
      if (action) {
        const r = await this.act(bot, action.type, action.payload);
        if (r.ok) return true;
      }
      const r = await this.act(bot, 'endTurn');
      if (r.ok) this.turnCounter = (this.turnCounter ?? 0) + 1;
      return true;
    }
    return false;
  }

  /** Run bots until the browser seat owes something (or the game ends). */
  async runBotsUntilUi({ timeoutMs = 20000, maxSteps = 400 } = {}) {
    const start = Date.now();
    for (let i = 0; i < maxSteps; i++) {
      const ob = this.uiObligation();
      if (ob && ob !== 'own-trade-open') return ob;
      const acted = await this.stepBots();
      if (!acted) {
        if (Date.now() - start > timeoutMs) return this.uiObligation();
        await sleep(50);
      }
    }
    return this.uiObligation();
  }

  close() {
    for (const b of this.bots) b.client.close();
  }
}
