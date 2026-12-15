/**
 * deliberation.js — OPTIONS + FILTER (the D in BDI: generating and scoring
 * desires, then picking one to commit to as an intention).
 *
 * Each tick we ask: given what I believe right now, what could I do, and which
 * is best? Three kinds of option exist:
 *   - pickup(parcel): go grab a specific free parcel, then deliver everything
 *   - deliver:        carry what I hold to the nearest delivery tile now
 *   - explore:        go and wait for / look for new parcels (the fallback)
 *
 * Every score answers the SAME question: "if I follow this plan, how many
 * points do I bank at the delivery tile, minus what the walk costs?"
 *     deliver = carried            - cost(stepsToDelivery,             n)
 *     pickup  = carried + parcel   - cost(stepsToParcel + parcelToDel, n + 1)
 * where cost(steps, k) = steps * (TIME_COST + k * lossPerParcelPerStep).
 * Because both include `carried`, a pickup wins exactly when the parcel is
 * worth more than the extra walk (the detour). This is what lets the bot
 * collect many parcels before delivering.
 */

import { TUNABLES } from './config.js';

/**
 * Generate and score every option available right now.
 * @param {import('./beliefs.js').Beliefs} beliefs
 * @param {import('./grid.js').Grid} grid
 * @param {number} decayPerStep reward one parcel loses per step (0 if no decay)
 * @param {number} capacity how many parcels I can carry (Infinity = no limit)
 * @returns {Array<{type:string, score:number, parcel?:object, target?:{x:number,y:number}}>}
 */
export function generateOptions(beliefs, grid, decayPerStep, capacity = Infinity) {
  const options = [];
  const me = beliefs.myTile;
  const dist = grid.distanceMap(me, beliefs.occupiedTiles()); // ONE search for everything
  const n = beliefs.carrying.size;
  const carried = beliefs.carriedValue();

  // Points lost walking `steps` while `k` parcels are losing value.
  const lossPerParcel = Math.max(decayPerStep, TUNABLES.MIN_LOSS_PER_PARCEL);
  const cost = (steps, k) => steps * (TUNABLES.TIME_COST + k * lossPerParcel);

  // --- pickup options (only if there is room in the bag) ------------------
  if (n < capacity) {
    for (const parcel of beliefs.availableParcels()) {
      const toParcel = dist.get(`${parcel.x},${parcel.y}`);
      const parcelToDelivery = grid.deliveryDistance(parcel.x, parcel.y);
      if (toParcel === undefined || parcelToDelivery === Infinity) continue; // unreachable
      const score = carried + parcel.reward - cost(toParcel + parcelToDelivery, n + 1);
      options.push({ type: 'pickup', parcel, target: { x: parcel.x, y: parcel.y }, score });
    }
  }

  // --- deliver option: the nearest delivery tile, read from the same map --
  if (n > 0) {
    let target = null;
    let steps = Infinity;
    for (const d of grid.deliveries) {
      const s = dist.get(`${d.x},${d.y}`);
      if (s !== undefined && s < steps) { steps = s; target = d; }
    }
    if (target) options.push({ type: 'deliver', target, score: carried - cost(steps, n) });
  }

  // --- explore: only when I have nothing to deliver (or can't deliver) ----
  if (!options.some((o) => o.type === 'deliver')) {
    options.push({ type: 'explore', score: TUNABLES.EXPLORE_SCORE });
  }

  return options;
}

/** Pick the single highest-scoring option. */
export function chooseBest(options) {
  let best = null;
  for (const o of options) {
    if (best === null || o.score > best.score) best = o;
  }
  return best;
}

/**
 * Do two options refer to the same concrete target? Used to decide whether a
 * newly-best option is genuinely different from what we're already doing.
 */
export function sameTarget(a, b) {
  if (!a || !b) return false;
  if (a.type !== b.type) return false;
  if (a.type === 'pickup') return a.parcel?.id === b.parcel?.id;
  if (a.type === 'deliver') return true; // "deliver" is one intention
  if (a.type === 'explore') return true;
  return false;
}
