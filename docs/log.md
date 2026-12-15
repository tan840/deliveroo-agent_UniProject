# Work log

Three lines per session: what was built, what broke, what was decided.
Test numbers come from `node tools/test-agent.mjs <server> 45000` (local server).

---

## 2026-12-15: Phase 0 (safety net + BDI bug fixes)

- **Built:** scoring by detour (pickup vs deliver in the same unit), one BFS distance map per decision,
  delivery-distance table, wait spot + spawner-based exploring, measured step time, capacity check,
  pickup belief fix (server reply has no ids), `MAX_WAITS`, agents mid-move block both tiles,
  sensing refresh while waiting, sight from `sensing.positions`, 5 s cooldown for unreachable parcels,
  opportunistic pickup, decay parsing for `frame`/`1m`/`1h`, tile changes (`onTile`), test harness.
- **Broke / found:** the server never sends sensing to a bot standing still when
  `observation_distance = -1` (`Sensor.js:70`, `!(distance > -1)` is always false) → worked around by
  stepping once when sensing goes quiet. The server's sight rule in this version is `dx+dy <= obs`
  (not `<` as the slides say) → we now use the server's own `positions` list instead of guessing.
  `missions_tournament` gives big penalties (forbidden tile) because the bot doesn't read missions yet (Phase 2).
- **Decided:** commit before every phase; compare versions side by side on identical local servers
  (one run per map is too noisy: parcels spawn at random).

### Baseline (end of Phase 0, 45 s runs)

| Map | Capacity | Sight | Score | Moves/s | Decision avg | Failed pickups | Loads per delivery |
|---|---|---|---|---|---|---|---|
| chaotic_maze (8080, shared with another bot) | 5 | all | 298 | 7.6 | 0.77 ms | 0 | 4,1,1,3,4 |
| chaotic_maze | 5 | all | 380 / 444 / 502 (60 s) | 8.1 | 0.74 ms | 0 | up to 5 |
| comb | unlimited | 5 | 361 / 437 / 530 (60 s) | 7.0 | 0.65 ms | 0 | up to 8 |
| crossroads (13 NPCs) | 1 | 8 | 537 / 562 (60 s) | 8.2 | 0.4 ms | 0 | 1 |
| circuit_directional (one-way) | 5 | 5 | 175 | 8.3 | 0.66 ms | 0 | 3,2,4 |
| diagonals_oneway | 20 | 5 | 449 | 8.2 | 0.8 ms | 0 | up to 5 |

Old vs new side by side (60 s, 2 swapped rounds): chaotic_maze 438 → 442 avg, comb 365 → 443 avg.
Open: twice a run on `crossroads` scored 0 (once with the old code, once with the new); it did not happen
again in later runs. Watch for it.
