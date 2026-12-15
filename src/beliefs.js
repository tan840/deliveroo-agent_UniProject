/**
 * beliefs.js — the agent's model of the world (the B in BDI).
 *
 * Beliefs are built from SENSING and kept up to date with BELIEF REVISION:
 *   - we remember parcels we saw even after they leave our sensing range,
 *   - we forget them when the evidence says they're gone (picked up, expired,
 *     or we're looking right at the empty tile),
 *   - parcel rewards decay over time, so we track WHEN we last saw each one and
 *     estimate its value locally.
 *
 * This module holds no strategy and does no planning — it only answers the
 * question "what do I currently believe is true?".
 */

export class Beliefs {
  constructor() {
    /** @type {{id?:string,name?:string,x:number,y:number,score:number}} */
    this.me = { x: 0, y: 0, score: 0 };

    /** @type {Map<string, {id:string,x:number,y:number,carriedBy:?string,reward:number,seenAt:number}>} */
    this.parcels = new Map();

    /** @type {Map<string, {id:string,x:number,y:number,seenAt:number}>} */
    this.agents = new Map();

    /** @type {Map<string, {id:string,reward:number,seenAt:number}>} parcels I am carrying */
    this.carrying = new Map();

    /** ms it takes a parcel to lose 1 reward point, or null for no decay */
    this.decayMs = null;

    /** observation distance from server config, used to decide "should I be able to see this?" */
    this.observationDistance = 5;

    /** @type {Map<string, number>} parcel id -> time I picked it up (ms) */
    this.recentlyPicked = new Map();

    /** @type {Map<string, number>} parcel id -> ignore it until this time (ms) */
    this.ignoredParcels = new Map();

    /**
     * Tiles the server says I can see right now (`sensing.positions`), and the
     * tile I stood on when it said so. null until the first sensing.
     * @type {Set<string>|null}
     */
    this.visible = null;
    this.visibleFrom = null;
  }

  /** Update my own position/score from a sensed self object or a move result. */
  updateMe(self) {
    if (!self) return;
    if (self.id !== undefined) this.me.id = self.id;
    if (self.name !== undefined) this.me.name = self.name;
    if (typeof self.x === 'number') this.me.x = self.x;
    if (typeof self.y === 'number') this.me.y = self.y;
    if (typeof self.score === 'number') this.me.score = self.score;
  }

  /** My integer tile (position is fractional mid-move; round for planning). */
  get myTile() {
    return { x: Math.round(this.me.x), y: Math.round(this.me.y) };
  }

  /** Am I standing still on a whole tile (not mid-move)? */
  get isSettled() {
    return Number.isInteger(this.me.x) && Number.isInteger(this.me.y);
  }

  /**
   * Ingest one sensing snapshot: refresh parcels and agents, and run revision.
   * @param {{self?:object, parcels?:any[], agents?:any[]}} sensing
   */
  applySensing(sensing) {
    const now = Date.now();
    if (sensing.self) this.updateMe(sensing.self);

    // The exact list of tiles I can see. Using it is more reliable than
    // re-computing "distance <= observation_distance" ourselves: the server's
    // rule has changed between versions (< vs <=).
    if (Array.isArray(sensing.positions)) {
      this.visible = new Set(sensing.positions.map((p) => `${p.x},${p.y}`));
      this.visibleFrom = this.myTile;
    }

    // --- Parcels -----------------------------------------------------------
    const sensedIds = new Set();
    for (const p of sensing.parcels || []) {
      sensedIds.add(p.id);

      if (p.carriedBy && p.carriedBy === this.me.id) {
        // It's one of mine. Keep it in `carrying`, not in the free-parcel map.
        this.carrying.set(p.id, { id: p.id, reward: p.reward, seenAt: now });
        this.parcels.delete(p.id);
        continue;
      }
      if (p.carriedBy) {
        // Carried by someone else => not available to me. Drop from options.
        this.parcels.delete(p.id);
        continue;
      }
      const pickedAt = this.recentlyPicked.get(p.id);
      if (pickedAt && now - pickedAt < 1000) {
        // I just picked it up, but the server hasn't confirmed yet. Don't
        // forget it yet, but don't add it to free parcels either.
        continue;
      }
      // A free parcel on the ground: (re)remember it with a fresh timestamp.
      this.parcels.set(p.id, {
        id: p.id, x: p.x, y: p.y, carriedBy: null, reward: p.reward, seenAt: now,
      });
    }

    // Revision: forget parcels I believe I'm carrying but no longer sense.
    // A carried parcel is always on my own tile, so it is always sensed; if it
    // is missing, it expired (or was delivered). Only revise on a real list.
    if (Array.isArray(sensing.parcels)) {
      for (const id of this.carrying.keys()) {
        if (!sensedIds.has(id)) this.carrying.delete(id);
      }
    }

    // Revision: forget remembered parcels we SHOULD have sensed but didn't.
    // If a parcel's tile is within our observation range and it wasn't in this
    // snapshot, it's gone (picked up or expired).
    for (const [id, parcel] of this.parcels) {
      if (sensedIds.has(id)) continue;
      if (this._withinObservation(parcel.x, parcel.y)) {
        this.parcels.delete(id);
      }
    }

    // Revision: forget parcels whose estimated reward has decayed to zero.
    for (const [id, parcel] of this.parcels) {
      if (this.rewardNow(parcel) <= 0) this.parcels.delete(id);
    }

    // Forget "recently picked" entries once they are old enough not to matter.
    for (const [id, pickedAt] of this.recentlyPicked) {
      if (now - pickedAt > 1000) this.recentlyPicked.delete(id);
    }
    for (const [id, until] of this.ignoredParcels) {
      if (until <= now) this.ignoredParcels.delete(id);
    }

    // --- Agents ------------------------------------------------------------
    const sensedAgents = new Set();
    for (const a of sensing.agents || []) {
      if (typeof a.x !== 'number' || typeof a.y !== 'number') continue;
      if (a.id === this.me.id) continue;
      sensedAgents.add(a.id);
      // Keep the position even when it is fractional (agent mid-move, e.g.
      // x = 3.6): occupiedTiles() then blocks BOTH tiles it is between.
      this.agents.set(a.id, { id: a.id, x: a.x, y: a.y, seenAt: now });
    }
    // Revision: forget agents that are gone. If I should be able to see where
    // an agent was and it is not in this snapshot, it left (or disconnected).
    // Agents out of sight are kept for a while, then aged out.
    for (const [id, a] of this.agents) {
      if (sensedAgents.has(id)) continue;
      if (this._withinObservation(a.x, a.y) || now - a.seenAt > 5000) this.agents.delete(id);
    }
  }

  /** Is tile (x,y) close enough that I should currently be able to see it? */
  _withinObservation(x, y) {
    if (this.observationDistance === -1) return true; // unlimited sight
    const me = this.myTile;
    // Best: the server's own list, if it was made from where I stand now.
    if (this.visible && this.visibleFrom?.x === me.x && this.visibleFrom?.y === me.y) {
      return this.visible.has(`${Math.round(x)},${Math.round(y)}`);
    }
    // Fallback: the stricter rule (<). Wrongly keeping a parcel for a moment
    // is cheaper than wrongly forgetting one I can actually see.
    return Math.abs(me.x - x) + Math.abs(me.y - y) < this.observationDistance;
  }

  /**
   * Estimated current reward of a parcel, accounting for decay since we saw it.
   * @param {{reward:number,seenAt:number}} parcel
   */
  rewardNow(parcel) {
    if (this.decayMs === null) return parcel.reward;
    const lost = Math.floor((Date.now() - parcel.seenAt) / this.decayMs);
    return parcel.reward - lost;
  }

  /** Free parcels I could go and pick up, each with its decayed reward. */
  availableParcels() {
    const out = [];
    const now = Date.now();
    for (const p of this.parcels.values()) {
      if ((this.ignoredParcels.get(p.id) ?? 0) > now) continue; // cooling down
      const r = this.rewardNow(p);
      if (r > 0) out.push({ ...p, reward: r });
    }
    return out;
  }

  /**
   * Don't consider this parcel for `ms` milliseconds. Used when I failed to
   * reach it, so I don't choose the same stuck target again straight away.
   */
  ignoreParcel(id, ms) {
    this.ignoredParcels.set(id, Date.now() + ms);
  }

  /** Do I believe a free parcel is lying on tile (x,y)? */
  hasParcelAt(x, y) {
    for (const p of this.parcels.values()) {
      if (p.x === x && p.y === y) return true;
    }
    return false;
  }

  /** Total decayed value of everything I'm carrying right now. */
  carriedValue() {
    let total = 0;
    for (const c of this.carrying.values()) {
      if (this.decayMs === null) total += c.reward;
      else total += Math.max(0, c.reward - Math.floor((Date.now() - c.seenAt) / this.decayMs));
    }
    return total;
  }

  /** Set of "x,y" tiles currently occupied by other agents (to route around). */
  occupiedTiles() {
    const set = new Set();
    // An agent mid-move (e.g. x = 3.6) is between tiles 3 and 4: block both.
    // For a settled agent, floor and ceil are the same tile.
    for (const a of this.agents.values()) {
      set.add(`${Math.floor(a.x)},${Math.floor(a.y)}`);
      set.add(`${Math.ceil(a.x)},${Math.ceil(a.y)}`);
    }
    return set;
  }

  /**
   * Record a successful pickup. The server's reply has NO parcel ids, only
   * how many were picked. A pickup takes every parcel on my tile, so every
   * free parcel I believe is on `tile` is now in my bag.
   * @param {any[]} pickedParcels the server's reply to emitPickup()
   * @param {{x:number,y:number}} tile where I stood when I picked up
   */
  onPickedUp(pickedParcels, tile) {
    if (!Array.isArray(pickedParcels) || pickedParcels.length === 0) return;
    const now = Date.now();
    for (const [id, parcel] of this.parcels) {
      if (parcel.x !== tile.x || parcel.y !== tile.y) continue;
      this.carrying.set(id, { id, reward: parcel.reward, seenAt: now });
      this.recentlyPicked.set(id, now);
      this.parcels.delete(id);
    }
  }

  /** Record a successful putdown (parcels delivered => no longer carried). */
  onPutDown(droppedParcels) {
    // emitPutdown() without arguments drops EVERYTHING I carry, so afterwards
    // I carry nothing — whatever the server's reply says.
    this.carrying.clear();
  }
}
