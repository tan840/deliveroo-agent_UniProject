# Challenge 1 Post-mortem (5 Dec): Why the Agent Finished in the Bottom 3

Result: bottom 3 of 15. Symptoms: **slow**, **skipped parcels**, **ignored the capacity setting**, **looked confused**.

> Status 15 Dec (end of Phase 0): **all 8 fixed** and tested on 6 local maps (see `docs/log.md`).
> #1 is now solved with `sensing.positions` (the server's own list of visible tiles). Note: the current
> server version actually uses `dx+dy <= observation_distance`, not `<`, so the safest fix was to stop guessing.
> Also found: with `observation_distance = -1` the server sends no sensing to a bot standing still (server bug);
> the bot now steps once when sensing goes quiet.

| # | Bug | Where | Symptom |
|---|-----|-------|---------|
| 1 | A tile at distance = observation_distance is treated as visible (`<=`), but the server shows only `dx+dy < observation_distance` (slide 6). Parcels at the edge get deleted from memory | `beliefs.js` `_withinObservation` | Skipped parcels / almost no memory |
| 2 | `TUNABLES.MAX_WAITS` missing → `++waits > undefined` never true | `config.js` / `agent.js` `_goTo` | Waits forever when blocked |
| 3 | Capacity read but pickup options still created when full | `deliberation.js` | Walks to parcels it can't carry |
| 4 | One BFS per option, path copied at every step, `queue.shift()`; repeated in `_shouldAbort` every step | `deliberation.js`, `grid.js` | Slow (13.7 ms vs 1.7 ms with one shared BFS) |
| 5 | A parcel it failed to reach is chosen again immediately | `agent.js` | Loops on a stuck target |
| 6 | Never picks up a parcel it walks over | `agent.js` `_goTo` | Skipped parcels |
| 7 | `parseDecayMs` ignores `'frame'`, `'1m'`, `'1h'` → treated as no decay | `config.js` | Wrong scoring |
| 8 | Agents mid-move ignored → walks into tiles about to be occupied | `beliefs.js` | Failed moves |

## Fix order
1. MAX_WAITS. 2. Sight edge: use `sensing.positions`, fall back to `<`. 3. Capacity: no pickup options when full; log config. 4. One BFS distance map per deliberation. 5. ~5 s cooldown for unreachable parcel ids. 6. Opportunistic pickup in `_goTo` if not full. 7. Decay parsing for `m`/`h`/`frame`. 8. Optional: block floor+ceil tiles of moving agents.

## How to verify
- Config log shows `capacity=… decay=… obs=…` matching the scenario.
- It walks back to a parcel it saw 6+ tiles ago (#1 fixed).
- When blocked by another agent it reroutes within ~3 s.
- With capacity 2 it never walks to a 3rd parcel while carrying 2.
