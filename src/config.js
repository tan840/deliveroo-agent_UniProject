/**
 * config.js — all the knobs in one place.
 *
 * Two kinds of settings live here:
 *   1. TUNABLES: numbers you change to alter the agent's "personality"
 *      (how greedy it is, when it decides to deliver, etc.). Start with these.
 *   2. Helpers that read the *server's* config object (movement speed, parcel
 *      decay) so the agent adapts to whatever map it is dropped into.
 *
 * Nothing here talks to the network. It is pure data + small pure functions,
 * which makes it the safest file to experiment in.
 */

export const TUNABLES = {
  // times to wait for a blocking agent before giving up and re-planning
  MAX_WAITS: 4,

  // points every step costs, even with no decay: time spent walking is time
  // not spent scoring. Higher = prefers nearby parcels more strongly.
  TIME_COST: 0.1,

  // minimum points one carried parcel "loses" per step, even with no decay.
  // Stops the bot from hoarding forever (parcels in the bag score nothing
  // until delivered). Higher = delivers sooner, with smaller loads.
  MIN_LOSS_PER_PARCEL: 0.02,

  // score of exploring/waiting: any reachable parcel worth more beats it
  EXPLORE_SCORE: 0.5,

  // a new plan must beat the current one by this many points to switch
  // (stops the bot from flip-flopping between two similar parcels)
  SWITCH_MARGIN: 1.5,

  // after failing to reach a parcel, ignore it for this long (ms)
  UNREACHABLE_COOLDOWN_MS: 5000,

  // failed moves in a row before giving up on a target
  MAX_MOVE_RETRIES: 3,

  // while waiting: if no sensing arrived for this long, step once to make the
  // server send a fresh one (see Agent._doExplore)
  SENSING_REFRESH_MS: 1000,

  // used until the server tells us its real movement duration
  DEFAULT_MOVE_DURATION: 500,
};

/**
 * Parse the server's "parcel decaying" setting into milliseconds-per-point.
 * The server runs a clock and the setting names one of its events:
 *   'frame' (one clock tick, config.CLOCK ms, default 50), '1s', '2s', '5s',
 *   '10s', '1m', '1h', or 'infinite' (parcels never decay).
 * Plain numbers / '500ms' are accepted too, just in case.
 *
 * @param {any} config the IOConfig object from socket.onConfig
 * @returns {number|null} ms it takes a parcel to lose 1 reward point, or null
 *                        if parcels never decay.
 */
export function parseDecayMs(config) {
  const setting = config?.GAME?.parcels?.decaying_event;
  if (setting === undefined || setting === null || setting === 'infinite') {
    return null; // parcels keep their reward forever
  }
  if (typeof setting === 'number' && setting > 0) return setting;
  if (typeof setting !== 'string') return null;

  if (setting.trim() === 'frame') return Number(config?.CLOCK) || 50;

  const m = setting.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/i);
  if (!m) {
    console.warn(`Unknown decaying_event '${setting}', assuming no decay`);
    return null;
  }
  const n = parseFloat(m[1]);
  const msPerUnit = { ms: 1, s: 1000, m: 60000, h: 3600000 };
  return n * msPerUnit[(m[2] || 'ms').toLowerCase()];
}

/**
 * Movement duration in ms, read from server config with a sane fallback.
 * @param {any} config
 * @returns {number}
 */
export function moveDuration(config) {
  const d = config?.GAME?.player?.movement_duration;
  return typeof d === 'number' && d > 0 ? d : TUNABLES.DEFAULT_MOVE_DURATION;
}

/**
 * Carrying capacity: -1 means infinite (the case for Challenge 1 Simple/Medium).
 * @param {any} config
 * @returns {number} capacity, or Infinity when the server reports -1 / missing.
 */
export function capacity(config) {
  const c = config?.GAME?.player?.capacity;
  if (c === undefined || c === null || c === -1) return Infinity;
  return c;
}

/**
 * Reward ONE parcel loses while I take one step.
 *   points lost per step = (ms per step) / (ms per lost point)
 * `stepMs` should be the REAL time a step takes (measured by the agent): with
 * network delay it is often much longer than the server's movement_duration.
 * @param {number|null} decayMs from parseDecayMs (null = no decay)
 * @param {number} stepMs
 * @returns {number} 0 when parcels never decay
 */
export function decayPerStep(decayMs, stepMs) {
  if (decayMs === null) return 0;
  return stepMs / decayMs;
}
