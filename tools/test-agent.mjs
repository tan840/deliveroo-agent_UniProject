// Test harness: runs the real Agent against one server and prints metrics as JSON.
// Usage:  node tools/test-agent.mjs http://localhost:8080 45000
// Needs a LOCAL server (it logs in as admin with the default password "admin").
import { DjsConnect } from '@unitn-asa/deliveroo-js-sdk/client';
import { Agent } from '../src/agent.js';
const host = process.argv[2], DURATION = +process.argv[3] || 45000;
const origLog = console.log; console.log = () => {};          // silence agent chatter
const errors = []; console.error = (...a) => errors.push(a.map(String).join(' ').slice(0, 150));
const { token } = await (await fetch(host + '/api/tokens', { method: 'POST', headers: { name: 'god', password: 'admin' } })).json();
const god = DjsConnect(host, token); let truth = [];
god.onSensing(x => { truth = x.parcels || []; });
const a = new Agent(DjsConnect(host, '', 'tester'));
const M = { dec: 0, decMs: 0, decMax: 0, movesOk: 0, movesFail: 0, pickOk: 0, pickFail: 0, loads: [], outcomes: {},
  stalls: 0, stallMs: 0, ghosts: 0, misses: 0, samples: 0, idleWalk: 0, waitWhileParcel: 0, waitSamples: 0, earlyDeliver: 0 };
let measuring = false, lastMove = Date.now();
const bo = a._bestOption.bind(a);
a._bestOption = () => { const t = performance.now(); const r = bo(); const d = performance.now() - t;
  if (measuring) { M.dec++; M.decMs += d; M.decMax = Math.max(M.decMax, d); } return r; };
const mv = a._tryMove.bind(a);
a._tryMove = async (dir) => { const r = await mv(dir); if (!measuring) return r;
  if (r) { M.movesOk++; const gap = Date.now() - lastMove; if (gap > 1000 && a.current?.type !== 'explore') { M.stalls++; M.stallMs += gap; }
    lastMove = Date.now(); if (a.current?.type === 'explore' && a.beliefs.observationDistance === -1 && a.beliefs.carrying.size === 0) M.idleWalk++; }
  else M.movesFail++; return r; };
const pk = a._tryPickup.bind(a);
a._tryPickup = async () => { const r = await pk(); if (measuring) (r.length ? M.pickOk++ : M.pickFail++); return r; };
const pd = a._tryPutdown.bind(a);
a._tryPutdown = async () => { if (measuring) M.loads.push(a.beliefs.carrying.size); return pd(); };
const ex = a._execute.bind(a);
a._execute = async (o) => {
  if (measuring && o.type === 'deliver' && a.beliefs.carrying.size < a.capacity && a.beliefs.availableParcels().length > 0) M.earlyDeliver++;
  const r = await ex(o); if (measuring) { const k = o.type + '->' + r; M.outcomes[k] = (M.outcomes[k] || 0) + 1; } return r; };
a.run().catch(e => errors.push('CRASH ' + e));
const within = (p) => { const me = a.beliefs.myTile, d = a.beliefs.observationDistance;
  return d === -1 || Math.abs(me.x - p.x) + Math.abs(me.y - p.y) < d; };
let score0;
setTimeout(() => { measuring = true; score0 = a.beliefs.me.score; lastMove = Date.now();
  setInterval(() => {
    const free = truth.filter(p => !p.carriedBy); const ids = new Set(free.map(p => p.id));
    const believed = [...a.beliefs.parcels.keys()];
    M.samples++; M.ghosts += believed.filter(id => !ids.has(id)).length;
    M.misses += free.filter(p => within(p) && !a.beliefs.parcels.has(p.id)).length;
    if (a.current?.type === 'explore') { M.waitSamples++; if (free.some(within)) M.waitWhileParcel++; }
  }, 500);
}, 4000);
setTimeout(async () => {
  const cfg = a.config?.GAME || {};
  const r = { map: cfg.title, cap: a.capacity, obs: a.beliefs.observationDistance, decay: a.beliefs.decayMs,
    score: a.beliefs.me.score - score0, stepMs: Math.round(a.stepMs),
    movesPerSec: +(M.movesOk / (DURATION / 1000)).toFixed(1), movesFail: M.movesFail,
    decisions: M.dec, decAvgMs: +(M.decMs / M.dec).toFixed(2), decMaxMs: +M.decMax.toFixed(1),
    stalls: M.stalls, stallMs: M.stallMs, pickOk: M.pickOk, pickFail: M.pickFail,
    loads: M.loads, earlyDeliver: M.earlyDeliver,
    ghostsPerSample: +(M.ghosts / M.samples).toFixed(2), missesPerSample: +(M.misses / M.samples).toFixed(2),
    idleWalkMoves: M.idleWalk, waitWhileParcelVisible: `${M.waitWhileParcel}/${M.waitSamples}`,
    outcomes: M.outcomes, errors: errors.slice(0, 3) };
  origLog(JSON.stringify(r)); process.exit(0);
}, 4000 + DURATION);
