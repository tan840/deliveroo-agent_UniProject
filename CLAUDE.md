# CLAUDE.md

> **READ THIS FIRST.** The top part describes *Tanvir's* project and how to work with him. It takes priority.
> The bottom part ("Course repo reference") is the generic description from the course's upstream repo.

## Who you are working with
Tanvir is a Master's student and **new to JavaScript**. He must **present and defend this code in an oral exam**, so he has to understand every line. Speed matters less than his understanding.

## How to work with Tanvir (always follow this)
1. **Explain the idea first**, in plain words, before showing any code.
2. Show code in **small pieces (max ~20 lines)** and **explain every line**.
3. **Don't write whole files or do big refactors unless he explicitly asks.** By default *he* types the code, and you guide and review.
4. When reviewing his code, **point out mistakes and explain why**. Don't silently rewrite.
5. **End each step with a short check question or mini exercise**, and wait for his answer or test output before the next step.
6. Before editing any file, say **which files and why**. After each working step, suggest a commit (he runs `git commit`).
7. Exception: you may write **test harnesses and throwaway scripts in `tools/`** when he asks, but explain how they work.
8. Work from the plan: **`docs/PLAN-challenge2.md`**, one phase and one step at a time. At the start of a session, read `docs/log.md`. At the end, help him add 3 lines to it (built / broke / decided).

## Safety rules (never break these)
- `.env` holds `TOKEN` and `LITELLM_API_KEY`. **Never print, `cat`, log or commit it**, and never write code that logs the key. (All `lab8-LLMs/*.mjs` print the key in their first `console.log`. Don't copy that pattern.)
- `.env` is gitignored, so keep it that way. `.env.example` lists variable **names only**.
- When committing, add specific paths (e.g. `git add src docs tools`), never `git add -A` blindly.
- Run every script **from the repo root** (dotenv loads `.env` from the current folder). Tanvir uses **Windows PowerShell**, and the path contains spaces and a `+`, so quote paths.
- The course game server and the LLM server need the **UniTN VPN**.

## The project in one paragraph
Autonomous Software Agents course (Univ. of Trento). The game is **Deliveroo.js**: a grid with parcel spawners, delivery tiles and walls, where agents pick up parcels (whose reward decays) and deliver them for points.
- **Part 1:** a BDI agent (beliefs + revision, options, intentions + revision, plan library, **plus a PDDL planner called when an intention activates**).
- **Part 2 (Challenge 2):** add a **second, LLM-based agent** (LLM-memory, LLM-Planner, LLM-Replanner, tools). It understands missions written in natural language and **communicates and coordinates** with the BDI agent.
- Deliverables: JS code + report (max 10 pages) + oral presentation.

## Current state (15 Dec 2026)
- `main.js` → `src/agent.js` (control loop), `src/beliefs.js`, `src/deliberation.js`, `src/grid.js` (directed BFS, `distanceMap`), `src/config.js` (`TUNABLES`).
- **Challenge 1 result: bottom 3 of 15.** Causes and fixes are in `docs/challenge1-postmortem.md`. Most fixes are in the working copy but **not committed yet** (Plan step 0.1). **Still open:** `beliefs._withinObservation` uses `<=`; it should use `sensing.positions` or `<`.
- `tools/test-agent.mjs`: a metrics harness against a **local** Deliveroo.js server (`localhost:8080`, admin password `admin`).
- lab8 (LLM exercises): 05 and 06 done; 02, 07A–C, 08B and 9 still to do.
- **Not built yet:** the LLM layer, the PDDL planner, the second agent, communication.

## Key facts about the APIs (SDK `@unitn-asa/deliveroo-js-sdk` 3.0.3)
- `DjsConnect(host, token)`. Events: `onSensing(s)` (with `s.self`, `s.parcels`, `s.agents`, `s.crates`, `s.positions` = the tiles visible right now), `onMap(w,h,tiles)`, `onTile`, `onConfig(cfg)` (`cfg.GAME.player.capacity` −1 = infinite, `observation_distance`, `movement_duration`; `cfg.GAME.parcels.decaying_event` ∈ `'frame'|'1s'|'2s'|'5s'|'10s'|'1m'|'1h'|'infinite'`), `onMsg(id, name, msg, reply)`.
- Actions: `emitMove(dir)` → `{x,y}` or false; `emitPickup()`; `emitPutdown(ids?)`; `emitSay(id,msg)`; `emitAsk(id,msg)` → reply; `emitShout(msg)`. **There is no `onYou`** (old API).
- Directions: `up` = y+1, `down` = y−1, `right` = x+1, `left` = x−1. Arrow tiles `↑↓←→` can only be entered moving in the arrow's direction.
- Sensing range: a tile is visible when `|dx|+|dy| < observation_distance` (strictly less).
- Missions arrive as chat messages (`emitShout` from mission agents in `missionAgents/`). Challenge 2 maps: `missionAgents/challenge2/26c2_*.json`.
- LLM: OpenAI-compatible server, `LITELLM_BASE_URL=https://llm.bears.disi.unitn.it/v1`, model from `LLM_MODEL` / `LOCAL_MODEL` (recommended `qwen3.8`; it may emit `<think>…</think>`, so strip it).
- PDDL: `@unitn-asa/pddl-client` (`onlineSolver`, `PddlProblem`, `Beliefset`, `PddlExecutor`). Public solver `https://solver.planning.domains:5001`.

## Docs in this repo
- `docs/PLAN-challenge2.md`: **the plan to follow**
- `docs/llm-integration-guide.md`: step-by-step code for the LLM mission layer (Plan Phase 2)
- `docs/challenge1-postmortem.md`: bug list after Challenge 1
- `docs/log.md`: daily 3-line log (create if missing)

---

# Course repo reference (generic, from upstream; some file names below don't exist in this copy)


This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

DeliverooAgent.js is an educational project for teaching multi-agent systems and AI concepts at the University of Trento. It uses the Deliveroo.js multiplayer simulation platform where autonomous agents navigate a grid, pick up parcels, and deliver them to earn points. The project progresses from reactive agents to reinforcement learning and LLM-based planning.

## Development Commands

### Update Dependencies
```bash
npm install @unitn-asa/deliveroo-js-sdk@latest
```

### Run Simulation
```bash
npm start
```

### Run Individual Mission Agents
```bash
node missionAgents/GoTo.js
node missionAgents/OnePickupAnotherDeliver.js
node missionAgents/deliverExactlyNParcels.js
node missionAgents/DoPutdownAt.js
node missionAgents/BonusGate.js
node missionAgents/QuestionAnswer.js
```

## Architecture

### Core Components

1. **Deliveroo.js SDK** (`@unitn-asa/deliveroo-js-sdk`): Provides the client library for connecting to the simulation environment via WebSocket
2. **PDDL Client** (`@unitn-asa/pddl-client`): Planning and Domain Definition Language integration for complex planning tasks
3. **OpenAI Integration**: LLM-based decision making and planning capabilities
4. **Mission Agents System**: Framework for creating custom game scenarios and reward systems

### Project Structure

```
├── index.js                   # Main entry point for simulation
├── missionAgents/            # Custom mission/agent implementations
│   ├── utils/
│   │   └── observeAsGod.js   # Core utility for agent/parcel tracking
│   ├── GoTo.js               # Coordinate-based mission
│   ├── OnePickupAnotherDeliver.js  # Collaborative delivery mission
│   ├── deliverExactlyNParcels.js   # Precision delivery mission
│   ├── DoPutdownAt.js        # Location-specific delivery mission
│   ├── BonusGate.js          # Checkpoint-based movement mission
│   └── QuestionAnswer.js     # Knowledge-based mission
└── lab[1-8]/                # Progressive learning exercises
```

### Mission Agents Pattern

All mission agents follow a common pattern:

1. **Configuration**: Load environment variables from `../.env`
2. **Mission Definition**: Define `BONUS_REWARD`, target coordinates/conditions, and `PROMPT`
3. **Connection**: Connect using `DjsConnect(HOST, TOKEN)` or hardcoded credentials
4. **Event Handling**: Use `socket.onSensing()` to monitor agent positions and actions
5. **Reward Assignment**: Use `socket.emit('reward', {agentId, points})` to award points
6. **Communication**: Use `socket.emitShout()` to broadcast mission prompts, `socket.emitSay()` for chat messages

### observeAsGod Utility

The most critical utility is `missionAgents/utils/observeAsGod.js`. It provides:

- **Agent tracking**: Tracks all agents with connection status, positions, and scores
- **Parcel lifecycle tracking**: Enhanced parcels with `initiallyPickedUpBy` and `deliveredBy` properties
- **Event listeners**: `onDelivery`, `onPutdown`, `onPickup`, `onMove` callbacks
- **State management**: Maps for `trackedAgents` and `trackedParcels`

Usage pattern:
```javascript
const { me, trackedAgents, trackedParcels } = await observeAsGod(socket, {
    onDelivery: ({agentId, parcels}) => { /* handle delivery */ },
    onPutdown: ({agentId, parcels}) => { /* handle putdown */ },
    onPickup: ({agentId, parcels}) => { /* handle pickup */ },
    onMove: ({agentId, x, y}) => { /* handle movement */ }
});
```

### Event-Driven Architecture

- Socket-based event handling with `onSensing`, `onDelivery`, `onMove`
- Asynchronous event processing with `process.nextTick()`
- Callback-based pattern for agent initialization
- Mission achievement tracking to prevent duplicate rewards

### Environment Configuration

Uses `.env` file for configuration:
- `HOST`: Deliveroo.js server URL
- `TOKEN`: Authentication token (ADMIN_TOKEN for admin operations)

## Code Conventions

1. **ES Modules**: Project uses `type: "module"` in package.json
2. **Mission constants**: Define rewards and conditions at file top
3. **Type safety**: Uses JSDoc comments for type definitions
4. **Async initialization**: Agent initialization uses Promise-based patterns
5. **Coordinate checking**: Movement events trigger only when agent reaches integer coordinates (`a.x%1 == 0 && a.y%1 == 0`)
6. **Parcel validation**: Check `reward > 1` to filter expired parcels before processing delivery events

## Key Patterns

### Reward Assignment Pattern
```javascript
const msg = 'Rewarded agent ' + c.name + ' for...';
console.log(msg);
socket.emitSay(me.id, msg);
socket.emit('reward', {agentId: c.id, points: BONUS_REWARD});
```

### Mission Achievement Tracking
```javascript
const missionAchievedAgentIds = [];
// Check and add to prevent duplicate rewards
if (!missionAchievedAgentIds.includes(agent.id)) {
    missionAchievedAgentIds.push(agent.id);
    // Award reward
}
```

### Connection Status Checking
```javascript
// Verify agent is still connected before processing
trackedAgents.get(agentId)?.connected
```

## Progressive Learning Structure

The `lab[1-8]/` directories demonstrate increasing complexity:
- **lab1-3**: Basic reactive agents
- **lab4-5**: Planning and coordination with PDDL
- **lab7**: Reinforcement learning approaches
- **lab8**: LLM-based planning and execution
