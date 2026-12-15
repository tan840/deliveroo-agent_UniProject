/**
 * agent.js — the control loop that wires everything together.
 *
 * This is the full BDI cycle from the roadmap:
 *
 *   sensing ──▶ BELIEFS ──▶ OPTIONS ──▶ FILTER ──▶ INTENTION ──▶ PLAN ──▶ ACT
 *      ▲                                                                   │
 *      └───────────────────────────────────────────────────────────────◀─┘
 *
 * Sensing is event-driven (it keeps Beliefs fresh in the background). The loop
 * below repeatedly deliberates to pick the best option, commits to it as the
 * current intention, and executes its plan — but it keeps re-checking whether a
 * clearly better option has appeared, and abandons the current plan if so
 * (intention revision). A hysteresis margin stops it from flip-flopping.
 */

import { Beliefs } from './beliefs.js';
import { Grid } from './grid.js';
import { generateOptions, chooseBest, sameTarget } from './deliberation.js';
import {
  TUNABLES, parseDecayMs, moveDuration, decayPerStep, capacity
} from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((res) => setTimeout(() => res(undefined), ms))]);

export class Agent {
  /** @param {import('@unitn-asa/deliveroo-js-sdk/client').DjsClientSocket} socket */
  constructor(socket) {
    this.socket = socket;
    this.beliefs = new Beliefs();
    this.grid = new Grid();
    this.config = {};
    this.moveDur = TUNABLES.DEFAULT_MOVE_DURATION;
    /** REAL ms per step, measured on every move (network delay included) */
    this.stepMs = TUNABLES.DEFAULT_MOVE_DURATION;
    this.stepMeasured = false;
    this.capacity = Infinity;
    /** the option we're currently committed to (for logging/revision) */
    this.current = null;
    /** @type {Map<string,number>} spawner "x,y" -> last time I could see it */
    this.spawnerSeenAt = new Map();
    /** time of the last sensing event from the server */
    this.lastSensingAt = 0;
  }

  /** Subscribe to events and wait for the essentials (map, config, identity). */
  async init() {
    const { socket, beliefs, grid } = this;

    // Keep beliefs live. These fire continuously for the whole game.
    socket.onSensing((sensing) => {
      beliefs.applySensing(sensing);
      this._markSpawnersSeen();
      this.lastSensingAt = Date.now();
    });
    socket.onMap((w, h, tiles) => grid.loadMap(w, h, tiles));
    socket.onTile((tile) => grid.updateTile(tile)); // a tile changed mid-game
    socket.onConfig((config) => this._applyConfig(config));

    // The SDK exposes promises that resolve on the first matching event.
    const map = await socket.map; // required — we can't plan without it
    grid.loadMap(map.width, map.height, map.tiles);

    const config = await withTimeout(socket.config, 3000);
    if (config) this._applyConfig(config);

    const me = await withTimeout(socket.me, 3000);
    if (me) beliefs.updateMe(me);

    console.log(
      `Map ${grid.width}x${grid.height}, ${grid.deliveries.length} delivery tiles, ` +
      `${grid.spawners.length} spawners, capacity=${this.capacity}, ` +
      `decay=${this.beliefs.decayMs ?? 'none'}ms/point, moveDur=${this.moveDur}ms`
    );
  }

  _applyConfig(config) {
    this.config = config;
    this.beliefs.decayMs = parseDecayMs(config);
    this.beliefs.observationDistance =
      config?.GAME?.player?.observation_distance ?? this.beliefs.observationDistance;
    this.moveDur = moveDuration(config);
    if (!this.stepMeasured) this.stepMs = this.moveDur; // a guess until we measure
    this.capacity = capacity(config);
  }

  /** Remember when I last saw each spawner tile (used by exploration). */
  _markSpawnersSeen() {
    const now = Date.now();
    for (const s of this.grid.spawners) {
      if (this.beliefs._withinObservation(s.x, s.y)) this.spawnerSeenAt.set(`${s.x},${s.y}`, now);
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // Deliberation helpers
  // ──────────────────────────────────────────────────────────────────────

  _bestOption() {
    const lossPerStep = decayPerStep(this.beliefs.decayMs, this.stepMs);
    const options = generateOptions(this.beliefs, this.grid, lossPerStep, this.capacity);
    return { best: chooseBest(options), options };
  }

  /**
   * Returns true if we should drop the committed intention, because either the
   * committed option no longer exists, or another option now beats it by more
   * than the switch margin. This is the anti-oscillation gate.
   * @param {object} committed
   */
  _shouldAbort(committed) {
    const { best, options } = this._bestOption();
    if (!best) return false;
    let liveScore = -Infinity;
    for (const o of options) {
      if (sameTarget(o, committed)) { liveScore = o.score; break; }
    }
    if (liveScore === -Infinity) return true;          // target vanished
    if (sameTarget(best, committed)) return false;      // still the best plan
    return best.score > liveScore + TUNABLES.SWITCH_MARGIN;
  }

  // ──────────────────────────────────────────────────────────────────────
  // The main loop
  // ──────────────────────────────────────────────────────────────────────

  async run() {
    await this.init();
    while (true) {
      // Act only from a whole tile; mid-move positions are fractional.
      if (!this.grid.ready || !this.beliefs.isSettled) { await sleep(20); continue; }

      try {
        const { best } = this._bestOption();
        this.current = best;
        await this._execute(best);
      } catch (err) {
        console.error('loop error, re-deliberating:', err); // never let one bad tick kill the agent
      }
      await sleep(10); // let queued sensing events flush between intentions
    }
  }

  /** Execute the plan for one committed intention. */
  async _execute(option) {
    switch (option.type) {
      case 'pickup': return this._doPickup(option);
      case 'deliver': return this._doDeliver(option);
      default: return this._doExplore();
    }
  }

  async _doPickup(option) {
    const id = option.parcel.id;
    // Target follows the parcel's believed position; returns null if it's gone.
    const targetGetter = () => {
      const p = this.beliefs.parcels.get(id);
      return p ? { x: p.x, y: p.y } : null;
    };
    const result = await this._goTo(targetGetter, () => this._shouldAbort(option));
    const here = this.beliefs.myTile;
    if (result === 'arrived' && this.beliefs.hasParcelAt(here.x, here.y)) {
      const picked = await this._tryPickup();
      this.beliefs.onPickedUp(picked, here);
      console.log(`picked up ${Array.isArray(picked) ? picked.length : '?'} parcel(s)`);
    }
    // Couldn't get there: ignore this parcel for a while, otherwise the next
    // decision would choose the same stuck target again (postmortem bug #5).
    if (result === 'unreachable' || result === 'blocked' || result === 'failed') {
      this.beliefs.ignoreParcel(id, TUNABLES.UNREACHABLE_COOLDOWN_MS);
    }
    return result;
  }

  async _doDeliver(option) {
    // Fix the delivery target once (don't let it hop between equal tiles).
    const target = option.target;
    const result = await this._goTo(() => target, () => this._shouldAbort(option));
    // The bag may already be empty: _goTo drops parcels as soon as it steps
    // onto a delivery tile, so only put down if something is left.
    if (result === 'arrived' && this.beliefs.carrying.size > 0) {
      const dropped = await this._tryPutdown();
      this.beliefs.onPutDown(dropped);
      console.log(`delivered ${Array.isArray(dropped) ? dropped.length : '?'} parcel(s), score=${this.beliefs.me.score}`);
    }
    return result;
  }

  async _doExplore() {
    const target = this._chooseExploreTarget();
    const me = this.beliefs.myTile;
    if (!target || (target.x === me.x && target.y === me.y)) {
      // The server only sends sensing when something changes NEAR me, and
      // with observation_distance -1 its check is broken: a bot standing still
      // never hears about new parcels. So if sensing has gone quiet, take one
      // step to a neighbour (the next decision walks me back). Moving always
      // makes the server send a fresh, complete sensing.
      if (Date.now() - this.lastSensingAt > TUNABLES.SENSING_REFRESH_MS) {
        await this._stepToAnyNeighbour();
        return 'refresh';
      }
      // Nothing better to do: stand still for a moment, then decide again.
      await sleep(this.moveDur * 2);
      return 'waiting';
    }
    // Abort exploring the moment a worthwhile pickup/deliver appears.
    const exploreOption = { type: 'explore', score: TUNABLES.EXPLORE_SCORE };
    return this._goTo(() => target, () => this._shouldAbort(exploreOption));
  }

  /**
   * Walk to a target tile, replanning every step so we adapt to moving agents
   * and the one-way map. Returns one of:
   *   'arrived'      reached the target
   *   'unreachable'  no path exists at all
   *   'gone'         the target disappeared (targetGetter returned null)
   *   'aborted'      a better intention appeared
   *   'failed'       too many consecutive move failures
   *   'blocked'      waited MAX_WAITS times for another agent to move
   *
   * @param {() => ({x:number,y:number}|null)} targetGetter
   * @param {() => boolean} shouldAbort
   */
  async _goTo(targetGetter, shouldAbort) {
    let failures = 0;
    let waits = 0;
    // The plan was chosen a moment ago, so skip the (costly) re-check on the
    // first round; from then on re-check before every step.
    let checkAbort = false;
    while (true) {
      if (!this.beliefs.isSettled) { await sleep(20); continue; }

      // First: is the job already finished (or impossible)? Only then ask
      // whether a better plan exists, so a finished job isn't called 'aborted'.
      const me = this.beliefs.myTile;
      const target = targetGetter();
      if (!target) return 'gone';
      if (me.x === target.x && me.y === target.y) return 'arrived';

      if (checkAbort && shouldAbort()) return 'aborted';
      checkAbort = true;

      const blocked = this.beliefs.occupiedTiles();
      let path = this.grid.pathTo(me, target, blocked);
      if (!path) {
        // No route avoiding agents. Does one exist if we ignore them? If yes,
        // an agent is blocking the only corridor — wait for it to move. If no,
        // the target is genuinely unreachable (walls / one-way tiles).
        const ignoringAgents = this.grid.pathTo(me, target, new Set());
        if (!ignoringAgents) return 'unreachable';
        if (++waits > TUNABLES.MAX_WAITS) return 'blocked';
        await sleep(this.moveDur);
        continue;
      }
      if (path.length === 0) return 'arrived';

      const step = path[0];
      if (blocked.has(`${step.x},${step.y}`)) {
        // Next tile is occupied right now; pause and re-plan.
        if (++waits > TUNABLES.MAX_WAITS) return 'blocked';
        await sleep(this.moveDur);
        continue;
      }

      const res = await this._tryMove(step.dir);
      if (res && typeof res.x === 'number') {
        this.beliefs.updateMe(res); // authoritative integer position
        failures = 0;
        waits = 0;

        // Opportunistic delivery: if this step landed me on a delivery tile while
        // carrying parcels, bank them now — free points, no extra travel.
        const here = this.beliefs.myTile;
        if (this.beliefs.carrying.size > 0 && this.grid.isDelivery(here.x, here.y)) {
          const dropped = await this._tryPutdown();
          this.beliefs.onPutDown(dropped);
        }
        // Opportunistic pickup: I'm standing on a free parcel and have room,
        // so grab it on the way (postmortem bug #6).
        if (this.beliefs.carrying.size < this.capacity && this.beliefs.hasParcelAt(here.x, here.y)) {
          const picked = await this._tryPickup();
          this.beliefs.onPickedUp(picked, here);
        }
      } else {
        failures++;
        if (failures > TUNABLES.MAX_MOVE_RETRIES) return 'failed';
        await sleep(this.moveDur / 2);
      }
    }
  }

  /** Take one step onto any free neighbouring tile (used to refresh sensing). */
  async _stepToAnyNeighbour() {
    const me = this.beliefs.myTile;
    const blocked = this.beliefs.occupiedTiles();
    const moves = [['right', 1, 0], ['left', -1, 0], ['up', 0, 1], ['down', 0, -1]];
    for (const [dir, dx, dy] of moves) {
      const x = me.x + dx;
      const y = me.y + dy;
      if (blocked.has(`${x},${y}`) || !this.grid.canEnter(x, y, dir)) continue;
      const res = await this._tryMove(dir);
      if (res && typeof res.x === 'number') this.beliefs.updateMe(res);
      return;
    }
  }

  /**
   * Where to go when there is no parcel worth picking up.
   *  1. I can see the whole map (observation_distance -1): walking around
   *     discovers nothing, so wait at the spawner closest to all the others.
   *  2. Limited sight: go to the spawner I have not seen for the longest
   *     time, preferring nearby ones (walking there costs time too).
   * Returns null when there is nowhere useful to go (then the bot waits).
   */
  _chooseExploreTarget() {
    const me = this.beliefs.myTile;
    const dist = this.grid.distanceMap(me, this.beliefs.occupiedTiles());

    const spot = this.grid.waitSpot;
    if (this.beliefs.observationDistance === -1 && spot && dist.has(`${spot.x},${spot.y}`)) {
      return spot;
    }

    const pool = this.grid.spawners.length ? this.grid.spawners : this.grid.deliveries;
    const now = Date.now();
    let best = null;
    let bestScore = -Infinity;
    let bestUnseenMs = 0;
    for (const s of pool) {
      const k = `${s.x},${s.y}`;
      const steps = dist.get(k);
      if (steps === undefined || steps === 0) continue; // unreachable, or I'm on it
      // Cap at 30 s so that a far-away, never-seen tile can't win at any distance.
      const unseenMs = Math.min(now - (this.spawnerSeenAt.get(k) ?? 0), 30000);
      const score = unseenMs - steps * this.stepMs; // both in milliseconds
      if (score > bestScore) { bestScore = score; best = s; bestUnseenMs = unseenMs; }
    }
    // Everything was seen in the last 2 s: nothing new to discover, just wait.
    return bestUnseenMs < 2000 ? null : best;
  }

  async _tryMove(dir) {
    const started = Date.now();
    try {
      const res = await this.socket.emitMove(dir);
      if (res) {
        // Average the real step time (moving average, 80% old + 20% new).
        this.stepMs = 0.8 * this.stepMs + 0.2 * (Date.now() - started);
        this.stepMeasured = true;
      }
      return res;
    } catch {
      return false; // ack timed out / server hiccup -> treat as a failed move
    }
  }

  async _tryPickup() {
    try { return await this.socket.emitPickup(); }
    catch { return []; }
  }

  async _tryPutdown() {
    try { return await this.socket.emitPutdown(); }
    catch { return []; }
  }
}
