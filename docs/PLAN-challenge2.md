# Plan: From Today to Challenge 2 (and the Final Submission)

> **For Claude Code:** work through this file **one phase at a time, one step at a time**.
> Follow the teaching rules in `CLAUDE.md`.
> At the start of a session, read `docs/log.md` to see where Tanvir stopped.
> At the end, help him add 3 lines to it: what was built, what broke, what was decided.
> Mark steps done here with `[x]` only after Tanvir has tested them.

Requirements come from the course slides (`7-F-Project-Presentation`, `1-F-Course-introduction`, `9-LLM-based-Planning`, `APIsForPlanning`, lab4–lab8).
The ⚖️ lines say which slide requirement each phase fulfils. That's what the examiner will check.

---

## What the course requires (the checklist the whole plan serves)

**Part 1: BDI agent (Challenge 1)**
- [x] Beliefs from sensing, with belief revision
- [x] Options, intentions, intention revision
- [x] Predefined plans (plan library: go-to with BFS, pick up, deliver, explore)
- [ ] **Automated planning: "once an intention is activated the agent must call the planner"** (PDDL) → Phase 4

**Part 2: LLM agent + BDI agent (Challenge 2)**
- [ ] A **second agent** that is LLM-based: it interprets objectives written in natural language, reasons over its context, and generates and refines a plan → Phases 2 + 5
- [ ] **LLM-memory**: the objective + observations from the game + beliefs from the BDI agent + the tool catalog, all updated dynamically → Phase 5
- [ ] **LLM-Planner**: decomposes the objective into actions or tools (Chain-of-Thought, etc.) → Phases 2 + 5
- [ ] **LLM-Replanner**: ReAct / Reflexion, refines the plan when observations or objectives change → Phases 2 + 5
- [ ] **Tools**: a catalog the LLM agent can use → Phase 5
- [ ] **Communication + coordination** between the two agents: exchange beliefs and intentions; e.g. the closest agent commits to a parcel → Phase 6

**Delivery:** JS code + report (max 10 pages) + oral presentation. Submit at least 1 week before the exam → Phase 8

**Challenge 2 scenarios** (`missionAgents/challenge2/26c2_1..10.json`, missions in `missionAgents/start.js`):

| # | Mission | Agents | Phase |
|---|---|---|---|
| 1 | Go to (19,19)/(20,19)/(21,19), +1000 una tantum | 1 | 2 |
| 2 | Drop a package in (1,1), +1000 | 1 | 2 |
| 3 | Calculate (5*(5+3)/2)+2 → reply in chat | 1 | 2 |
| 4 | Never walk on (13..16,15), −1000 each time | 1 | 2 |
| 5 | Deliver exactly N parcels at a time | 1 | 3 |
| 6 | Never deliver on (15..16,31..32), −500 | 1 | 2 |
| 7 | Delivery total reward ≤ 10 → +1000 each time | 1 | 3 |
| 8 | One agent picks up, the other delivers → +200/+500 | **2** | 6 |
| 9 | Red light / green light, −10 per move on red | 1 | 2 |
| 10 | Both agents within distance 3 of (19,5), waiting for each other → +500 | **2** | 6 |

---

## Phase 0: Safety net and baseline (½ day)

⚖️ It protects everything that comes after it.

- [x] **0.1 Commit the current work.** (done 15 Dec: `a97ba43`) `src/` has a lot of uncommitted improvements (measured step time, `distanceMap`, exploration by spawner, `recentlyPicked`, `MAX_WAITS`). Review `git diff --stat` with Tanvir, then commit: `git add src tools docs CLAUDE.md && git commit -m "BDI fixes after challenge 1"`. Do **not** add `.env`.
- [x] **0.2 Fix the sight-edge bug** (done 15 Dec: `positions` + `<` fallback. The current server uses `<=`; see `docs/log.md`) (bug #1 in `docs/challenge1-postmortem.md`). `beliefs._withinObservation` still uses `<=`, but the server only shows tiles with `dx+dy < observation_distance` (slide 6). Better: use `sensing.positions`, the tiles the server says are visible right now (lab2 slide 4), and fall back to `<` only when `positions` is missing. Teach the idea first, and let Tanvir write it.
- [x] **0.3 Check the remaining postmortem bugs** (done 15 Dec: #5 cooldown, #6 opportunistic pickup, #7 decay parsing all fixed) (#3 capacity, #5 cooldown, #6 opportunistic pickup, #7 decay `'frame'`/`'1m'`/`'1h'`). For each one: read the current code, say whether it's fixed, and if not, guide the fix.
- [x] **0.4 Record a baseline** (done 15 Dec, in `docs/log.md`) with `node tools/test-agent.mjs http://localhost:8080 45000` (local server). Save the JSON numbers to `docs/log.md`. Every later phase is compared against them.

- [x] **0.5 React to tile changes** (`socket.onTile` → `grid.updateTile`). Added 15 Dec.
- [x] **0.6 Sensing refresh while waiting.** With `observation_distance = -1` the server never sends sensing to a bot standing still (server bug, `Sensor.js:70`). The bot steps once when sensing goes quiet. Added 15 Dec.

**Done when:** everything is committed, bug #1 is fixed, and the baseline is in `docs/log.md`. ✅ **Phase 0 done 15 Dec.**

---

## Phase 1: Finish lab8 (Tanvir codes, Claude Code only reviews) (1–2 days)

> **Postponed (15 Dec):** Tanvir decided to go straight from Phase 0 to Phase 2 and come back to lab8 later.
> Phase 2 still uses the lab8 ideas (memory, ReAct, planner–executor), so explain them as they come up.

⚖️ It teaches the LLM concepts (memory, tools, ReAct, planner–executor) that Phases 2 and 5 use.

The walkthrough is in the claude.ai Project doc `lab8-walkthrough.md`. In short:
- [x] Ex 5 (tool execution + final answer). Small fix: `.trim()` the Action Input.
- [x] Ex 6 (tool registry)
- [ ] Ex 2: `/memory`, `/reset`, `USE_MEMORY` in `02-chat-simple.mjs`
- [ ] Ex 7A: run the ReAct loop and explain `maxIterations`
- [ ] Ex 7B: scratchpad (`turnMessages`) vs long-term memory (`messages`)
- [ ] Ex 7C: runtime checks (more than one action, Action + Final Answer together)
- [ ] Ex 8B: planner → executor → final answer (decoupled planning)
- [ ] Ex 9: `9_07C_DeliverooAgent.mjs`. **It must be fixed first:** `socket.onYou` doesn't exist in SDK 3.0.3, so replace it with `socket.onSensing(({ self }) => …)`. Then read the `_SOL` variant, which is driven by `socket.onMsg`, exactly like our missions.

Rules: Tanvir writes the code. Claude Code explains, reviews and asks the check questions. Compare with the `_SOL` files only *after* he has tried.
Reminder: all lab8 files print the API key in their first `console.log`. Remove ` and token ${apiKey}` from them.

**Done when:** Tanvir can explain ReAct, scratchpad vs memory, and planner–executor without looking.

---

## Phase 2: LLM mission layer inside the BDI agent (2–3 days)

⚖️ LLM-memory, LLM-Planner, LLM-Replanner, tool use (arithmetic), plan validation (lecture 9). Covers scenarios 1, 2, 3, 4, 6, 9.

**Follow `docs/llm-integration-guide.md`, Steps 0–10.** It's already written in small explained pieces.
Files: `src/llm/client.js`, `prompts.js`, `goals.js`, `memory.js`, `planner.js`, `missionBrain.js`, plus small additions to `beliefs.js`, `grid.js`, `deliberation.js`, `agent.js`.

⚠️ **Adapt the guide to the current code.** The guide was written for the Dec 5 version of `src/`:
- `generateOptions` now takes `decayPerStep` (not `stepCost`). Use it in the mission option scores.
- Use `grid.distanceMap(me, blocked)` (one BFS) instead of calling `grid.distanceTo` once per target.
- Check whether `occupiedTiles()`, `isDelivery()` and `_goTo` still look as the guide expects before editing them.

Extra steps:
- [ ] **2.A Offline test harness.** Write `tools/sim-llm-test.mjs`: a fake socket (12×12 grid, emitMove/Pickup/Putdown/Say) plus a **fake `ask`** function that returns fixed JSON. It sends the mission texts of scenarios 1–4, 6 and 9 and checks: goto reached, deliver_at done, "22" sent, 0 steps on avoid tiles, 0 moves during red light, and a wall target is rejected and then corrected. Claude Code may write this harness for Tanvir (it's test code, not exam material), but must explain how it works.
- [ ] **2.B Live test** with the VPN against the course server and/or a local server running the real mission agents (see Phase 7).
- [ ] **2.C Log the LLM's rejected answers** (`[llm] try N rejected`) to a file, so the report can quote how often validation caught errors.

**Done when:** the offline harness passes and scenarios 1, 2, 3, 4, 6 and 9 work live at least once.

---

## Phase 3: Remaining single-agent missions (1 day)

⚖️ Shows that the goal menu + BDI design can be extended.

- [ ] **3.1 `deliver_exactly` (scenario 5):** while active, deliver only when `carrying.size === count`. Don't pick up beyond `count`. Skip the opportunistic drop in `_goTo` unless the count matches.
- [ ] **3.2 `deliver_max_value` (scenario 7):** choose a subset of carried parcels whose rewards sum to ≤ threshold, and drop only those with `emitPutdown([ids])`. Small subset-sum: try the parcels sorted by reward, greedily.
- [ ] Add both to the offline harness.

---

## Phase 4: PDDL planner in the BDI loop (2 days)

⚖️ Part 1 requirement: *"Once an intention is activated the agent must call the planner to have the plan to execute."* Slides: `APIsForPlanning` (PddlMove), lab5.

Read first: `lab5-APIsForPlanning/README.MD`, `3beliefset.js`, `4domain.js`, `intention_revision.js` (it has a PddlMove sketch).

- [ ] **4.1 Domain.** `lab5-APIsForPlanning/domain-deliveroo.pddl` only has the `right` action. Tanvir completes `left`, `up` and `down` (same pattern). Remember the coordinates: `up` = y+1.
- [ ] **4.2 Problem from beliefs.** Build a `Beliefset` from the grid: a tile object per walkable tile, plus `(right t1 t2)` etc. **only where `grid.canEnter(t2, dir)` is true**. That's how one-way arrows and avoid tiles get into the planner. Goal: `and (at me x_y)`.
- [ ] **4.3 Planner plan.** A `pddlGoTo(target)` that calls `onlineSolver(domain, problem)` with a **timeout** (e.g. 3 s, using `Promise.race`). It executes the returned moves with the existing `_tryMove`. On timeout, no plan, or a failed move, it **falls back to BFS**. After solving, re-check whether the intention is still valid, because beliefs may be outdated (slide warning).
- [ ] **4.4 Switch.** `TUNABLES.USE_PDDL` (true/false). Log which planner produced each plan. Measure planner latency (the public solver `https://solver.planning.domains:5001` can be slow). Optional: run planning-as-a-service locally (`PAAS_HOST=http://localhost:5001`).
- [ ] **4.5 Cache** plans per (from, to, blocked-set hash), so the same request isn't sent twice.

**Done when:** go-to intentions are planned with PDDL when it is fast enough, BFS takes over otherwise, and the baseline score doesn't get worse with `USE_PDDL=true`.

---

## Phase 5: The second agent, an LLM agent (3 days)

⚖️ Part 2: "Extend your software including a second LLM-based software agent". Required parts: memory, planner, replanner, tools. Lecture 9: hybrid planning.

**Architecture (decide together with Tanvir, then write it in `docs/architecture.md`):**
- Two processes from the same codebase: `npm run bdi` (Agent A, the BDI agent from Phases 0–4) and `npm run llm` (Agent B).
- `.env`: `TOKEN_A`, `TOKEN_B` (two agents in the same team), `TEAMMATE_NAME` or the id exchanged at startup.
- **Agent B = LLM agent.**
  - **Memory:** objective(s) + its own sensing summary + beliefs received from A + the tool catalog + recent observations (the `LLMMemory` sliding window).
  - **Planner:** produces a short JSON plan of tool calls (like lab8 08B).
  - **Executor:** a ReAct loop with runtime checks (lab8 07C).
  - **Replanner:** replans when a tool fails, the objective changes, or a teammate message arrives.
- **Tool catalog for B** (each tool is a JS function with a one-line description in the prompt): `get_state()`, `go_to(x,y)` (runs BFS/PDDL, never single moves through the LLM), `pick_up()`, `put_down(ids?)`, `answer(expression)`, `tell_teammate(json)`, `set_constraint(type, tiles)`.
- The mission understanding from Phase 2 (`MissionBrain`) is reused by B. Constraints such as `avoid_tiles` and `no_deliver_at` are **forwarded to A** so both agents obey them.
- **Open question for Tanvir:** the slides say "the list of tools you can use is predefined and available on a server". Check Moodle or ask the professor whether a course tool server or catalog exists. If it does, B's catalog must use it.

- [ ] 5.1 `docs/architecture.md` with a diagram (A ⇄ B messages, B's memory/planner/executor).
- [ ] 5.2 Entry points `bdi.js` / `llm.js`, plus `package.json` scripts.
- [ ] 5.3 B's tools + catalog prompt + ReAct executor (reuse the lab8 structure).
- [ ] 5.4 B runs scenario 1 and 3 by itself.

---

## Phase 6: Communication and coordination (2 days)

⚖️ "The two agents can communicate one another, exchange beliefs … and coordinate (e.g., the closest agent will commit to pickup a new parcel)". Lab6, lecture 2 (agent communication).

Read first: `lab6-AgentsCommunicationAndCoordination/README.MD`, `3ask.js`, `4reply.js`, `7pickup.js`.

- [ ] **6.1 Protocol.** JSON messages with a version and a type: `{v:1, type:'hello'|'beliefs'|'claim'|'release'|'goal'|'constraint'|'handoff'|'at_meeting', ...}`. Write it down in `docs/protocol.md`. Ignore messages from anyone except the teammate (anyone can send messages!).
- [ ] **6.2 Share beliefs** every ~1 s: parcels (id, x, y, reward, seenAt) and agents. The receiver merges by `seenAt` (newest wins).
- [ ] **6.3 Claim protocol** (lab6 `7pickup.js`): before committing to a parcel, `emitAsk` the teammate with your distance. The closer one wins; break ties by id. On no reply (timeout ~300 ms), go ahead.
- [ ] **6.4 Scenario 8, handoff:** A picks up and drops at a handoff tile near B, sends `handoff`; B picks it up and delivers.
- [ ] **6.5 Scenario 10, meeting:** both go within distance 3 of (19,5), send `at_meeting`, and wait until both have arrived.

---

## Phase 7: Test on the real Challenge 2 setup (1 day, then repeat after each phase)

- [ ] Local Deliveroo.js server with each `missionAgents/challenge2/26c2_N.json` map. Run the matching mission agent from `missionAgents/start.js` (uncomment the right `args`; it needs `ADMIN_TOKEN` in `.env`).
- [ ] Per scenario, record in `docs/log.md`: score, bonus earned yes/no, penalties, LLM rejections.
- [ ] One full run on the course server (VPN) before the challenge date.

---

## Phase 8: Report and presentation (2–3 days, start notes now)

Report outline (max 10 pages):
1. Problem + architecture overview (diagram)
2. Beliefs and belief revision (sight edge, memory, decay estimate)
3. Deliberation: options, scoring, intention revision, hysteresis
4. Planning: plan library (BFS) + PDDL, fallback, latency numbers
5. LLM agent: memory, planner (goal menu / tool plans), replanner (validation feedback, failure replan), tools, reflex vs LLM
6. Communication + coordination protocol
7. Results (Challenge 1 → after fixes → Challenge 2 numbers from `docs/log.md`) and known limits

---

## Order, and what to cut if time runs out
Order: 0 → 2 → 3 → 6.1–6.3 → 1 (lab8, postponed: do it before the LLM agent) → 5 → 6.4–6.5 → 4 → 7 → 8.
(PDDL is placed late because it doesn't change any Challenge 2 score, but it **is** required for the exam, so don't skip it: at minimum do 4.1–4.3 with BFS fallback.)

If behind, cut in this order: 6.5 → 6.4 → 3.2 → 4.5 → fewer tools in 5. **Never cut:** a stable BDI agent, a working LLM agent with memory/planner/replanner, PDDL with fallback, and the report.

## Open questions (ask Tanvir, then write the answers here)
- Challenge 2 date: ____  Submission deadline: ____  Oral exam: ____
- Teammate (groups of 2) or solo? ____
- Does the course provide a tool server/catalog for the LLM agent? ____
- Second token for agent B: how do we get it? ____
