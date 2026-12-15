# Adding the LLM to the Agent: Step-by-Step Guide

> **Note for Claude Code (added 15 Dec):** this guide was written for the 5 Dec version of `src/`, and `src/` has changed since. Before following each step, read the current file and adapt:
> - `generateOptions(beliefs, grid, decayPerStep, capacity)` now takes **`decayPerStep`**, not `stepCost`. Use it in the mission option scores.
> - Use **`grid.distanceMap(me, blocked)`** (one BFS) and look targets up in it, instead of `grid.distanceTo` per target.
> - Check `occupiedTiles()`, `isDelivery()`, `_goTo()` and `sameTarget()` before editing.
> - Keep the teaching rules in `CLAUDE.md`: Tanvir types the code; you explain and review.


**Goal:** the game server sends **missions** as chat messages, like "Go to (19,19) for 1000 pts", "Do not go through tiles …", or "Calculate 5*(5+3)/2". An LLM reads each message and turns it into a **structured goal**. The BDI agent you already have then carries that goal out.

That is exactly the role the course gives the LLM. The intro slide says *"The LLM does not replace the BDI agent — it extends how the agent can be instructed and controlled."* The project slides also require three parts, and this guide builds all three:
- **LLM-memory**: the context the LLM sees (missions, observations from the game) → Step 5
- **LLM-Planner**: turns a natural-language objective into an action/goal → Steps 3, 4, 6
- **LLM-Replanner**: refines the plan when it is wrong or the world changes → Steps 6, 8

This guide is built around the 10 Challenge 2 scenarios in `missionAgents/challenge2/`:

| # | Mission message | Goal type we create |
|---|---|---|
| 1 | Go to one of (19,19) (20,19) (21,19), 1000 pts | `goto` |
| 2 | Drop a package in 1,1, 1000 pts | `deliver_at` |
| 3 | Calculate 5*(5+3)/2 | `answer` (our code does the maths) |
| 4 | Do not go through tiles (13,15)… or penalty | `avoid_tiles` |
| 5 | Deliver exactly one package at a time | `deliver_exactly` (exercise) |
| 6 | Do never deliver in (15,32)… | `no_deliver_at` |
| 7 | Deliver total reward ≤ 10 → bonus | `deliver_max_value` (exercise) |
| 8 | Pick up by one agent, deliver by the other | needs 2 agents, Part 2 |
| 9 | Red light / green light | a **reflex**, no LLM (Step 7) |
| 10 | Both agents near (19,5) | needs 2 agents, Part 2 |

**Status of this code:** every snippet below was run in a simulated game with a *fake* LLM. It produced: goto reached, deliver_at done, answer "22" sent, 0 steps on avoid tiles, 0 moves during red light, and an invalid LLM answer was caught and corrected. It has **not** been tested against the real LLM server yet. That needs the VPN, and Step 1 is where you test it.

New files go in `src/llm/`. The existing files only get small additions.

---

## Step 0: Keep the key private (10 min)

**Idea:** the key is like a password tied to your name. It must live only in `.env`, a file Git ignores, and never inside code. `.gitignore` already lists `.env`, and git doesn't track it.

`.env` needs:
```
LITELLM_BASE_URL=https://llm.bears.disi.unitn.it/v1
LITELLM_API_KEY=<your key>
LLM_MODEL=qwen3.8
```
Add the same names to `.env.example`, but with `LITELLM_API_KEY=your-key-here`.

⚠️ lab8's code prints the key (`console.log(... token ${apiKey})`). Never copy that line.

Check that git can't see it: `git status` should **not** list `.env`.

**Check:** why does `.env.example` exist at all, if it doesn't contain the key?

---

## Step 1: Talk to the LLM (`src/llm/client.js`)

**Idea:** one small function, `askLLM(messages)`, that hides the network details. Everything else calls it. The server is "OpenAI-compatible", so the `openai` npm package (already installed) can talk to it.

```js
import OpenAI from 'openai';

let client = null; // built on first use, i.e. AFTER dotenv has loaded .env

function getClient() {
  if (client) return client;
  const apiKey = process.env.LITELLM_API_KEY;
  if (!apiKey) throw new Error('LITELLM_API_KEY is missing from .env');
  client = new OpenAI({ baseURL: process.env.LITELLM_BASE_URL, apiKey });
  return client;
}
```
- `let client = null`: we **don't** create the client right away. In ESM, every `import` runs before `main.js` reaches `dotenv.config(...)`. If we read `process.env` at import time, the key would still be `undefined`. This is called *lazy creation*.
- `getClient()`: the first call builds the client; later calls reuse it.
- The `throw` gives a clear error message instead of a confusing "401 Unauthorized" from the server.

```js
/** Send a list of chat messages, get the model's text answer back. */
export async function askLLM(messages, { temperature = 0 } = {}) {
  const res = await getClient().chat.completions.create(
    { model: process.env.LLM_MODEL || 'qwen3.8', messages, temperature },
    { timeout: 20_000 }, // never wait more than 20 s
  );
  const text = res.choices?.[0]?.message?.content ?? '';
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(); // drop "thinking" text
}

/** Names of the models the server offers (to check the model name). */
export async function listModels() {
  const page = await getClient().models.list();
  return page.data.map((m) => m.id);
}
```
- `messages`: a list of `{role, content}`. The role is `system` (rules), `user` (input) or `assistant` (the model's earlier replies).
- `temperature: 0`: no creativity. We want the same answer for the same message.
- `timeout`: if the server hangs, fail after 20 s instead of hanging forever.
- `?.` and `?? ''`: if the reply is oddly shaped, use `''` instead of crashing.
- The `<think>…</think>` removal: Qwen3 models often "think out loud" before answering. We throw that part away.

**Test** with a new file, `tools/llm-hello.js` (VPN on; run from the repo root):
```js
import 'dotenv/config';
import { askLLM, listModels } from '../src/llm/client.js';

console.log('models:', await listModels());
console.log(await askLLM([{ role: 'user', content: 'Say hello in five words.' }]));
```
Run `node tools/llm-hello.js`. Check that `qwen3.8` appears in the model list. If the name is slightly different, put the exact name in `.env`.

**Check:** what would go wrong if `client.js` did `new OpenAI({ apiKey: process.env.LITELLM_API_KEY })` at the top of the file?

---

## Step 2: Hear the missions (just log them)

**Idea:** the mission agents send their prompt with `emitShout`, which reaches your agent as a `msg` event. Before you add any LLM logic, *look at what arrives*.

In `agent.js` → `init()`, under `socket.onConfig(...)`, add:
```js
socket.onMsg((id, name, msg) => console.log(`[msg] ${name} (${id}):`, msg));
```
- `id`: who sent it. You'll need it later to reply to that sender (Step 8).
- `msg`: usually a string, but it can be any value. That's why Step 7 converts it.

**Test:** run against the server while a mission is active, and copy a few real messages into your notes.

**Check:** a mission is shouted once, at the start. What happens if your agent connects *after* the shout? (Write the answer down. It's a "known limit" for your report.)

---

## Step 3: The goal menu (`src/llm/prompts.js`)

**Idea:** don't let the LLM answer in free text. Give it a **fixed menu** of goal types, written as JSON. Your code can then check the answer, and the BDI agent knows exactly how to execute each type. This is the "LLM interprets → structured goal → BDI executes" pattern (the *Hybrid Planning* slide in lecture 9).

```js
export const PLANNER_PROMPT = `
You turn game messages into ONE goal for a parcel-delivery robot on a grid.
Reply with a single JSON object and nothing else. Allowed goals:
{"type":"goto","targets":[{"x":0,"y":0}],"bonus":100}        reach any one of the tiles
{"type":"deliver_at","targets":[{"x":0,"y":0}],"bonus":100}  deliver parcels on one of the tiles
{"type":"avoid_tiles","targets":[{"x":0,"y":0}]}             never walk on these tiles
{"type":"no_deliver_at","targets":[{"x":0,"y":0}]}           never deliver on these tiles
{"type":"deliver_exactly","count":3}                         deliver exactly N parcels each time
{"type":"deliver_max_value","threshold":10}                  each delivery must total <= threshold
{"type":"answer","expression":"2+2"}                         a maths question
{"type":"ignore"}                                            nothing I can use
Rules:
- Copy coordinates exactly as written in the message.
- A penalty or a negative bonus means: avoid it.
- Never do maths yourself: put the calculation in "expression".
- Messages that only explain the rules of a game (no tiles, no question): ignore.
`.trim();
```
- The backticks make a multi-line string. `.trim()` removes the blank first and last lines.
- One example per goal type: LLMs copy examples better than they follow descriptions.
- `"expression"` instead of `"answer"`: LLMs are bad at arithmetic, so the LLM only *picks* the calculation and our code computes it. That is a **tool** (lab8: "Do not calculate arithmetic yourself").

**Check:** for scenario 4 ("Do not go through tiles (13,15) … or you will be penalized"), which JSON should the LLM return?

---

## Step 4: Check the LLM's answer (`src/llm/goals.js`)

**Idea:** LLM output is **untrusted**. It may wrap the JSON in text, invent a goal type, or give a wall as a target. Lecture 9's "Plan Validation" slide: *check structure with rules, and if validation fails, revise or regenerate.*

```js
const TILE_GOALS = ['goto', 'deliver_at', 'avoid_tiles', 'no_deliver_at'];
const ALL_GOALS = [...TILE_GOALS, 'deliver_exactly', 'deliver_max_value',
  'answer', 'ignore'];

/** Take the {...} part of the LLM's text and parse it. null if impossible. */
export function parseGoal(text) {
  const match = text.match(/\{[\s\S]*\}/); // from the first { to the last }
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}
```
- `[...TILE_GOALS, ...]`: the spread operator copies one list into a new one.
- The regex finds the JSON even if the model writes "Sure! {…}". `[\s\S]*` means "any characters, including new lines".
- `try/catch`: `JSON.parse` *throws* on broken JSON, and we turn that into `null`.

```js
/** Rule-based plan validation. Returns an error message, or null if OK. */
export function validateGoal(goal, grid) {
  if (!goal || !ALL_GOALS.includes(goal.type)) return `unknown goal type "${goal?.type}"`;
  if (TILE_GOALS.includes(goal.type)) {
    if (!Array.isArray(goal.targets) || goal.targets.length === 0) return 'targets must be a non-empty list';
    for (const t of goal.targets) {
      if (!Number.isInteger(t?.x) || !Number.isInteger(t?.y)) return `target ${JSON.stringify(t)} needs whole-number x and y`;
      if (goal.type === 'goto' && !grid.isWalkable(t.x, t.y)) return `(${t.x},${t.y}) is a wall or off the map`;
    }
  }
  if (goal.type === 'deliver_exactly' && !(goal.count >= 1)) return 'count must be 1 or more';
  if (goal.type === 'deliver_max_value' && !(goal.threshold > 0)) return 'threshold must be above 0';
  if (goal.type === 'answer' && !/^[\d\s+\-*/().]+$/.test(goal.expression ?? '')) return 'expression may only use numbers and + - * / ( )';
  return null;
}
```
- It returns **an error message, not just false**. Step 6 sends that message back to the LLM so it can fix its answer.
- The `goto` target is checked against the real map (`grid.isWalkable`). For `avoid_tiles`, walls are allowed (avoiding a wall is harmless).
- The `answer` regex allows only digits, spaces and `+ - * / ( )`. That makes it safe to compute in Step 8: no code can sneak in.

**Check:** what does `validateGoal({type:'goto', targets:[{x:'3', y:4}]}, grid)` return, and why?

---

## Step 5: LLM-memory (`src/llm/memory.js`)

**Idea:** the LLM forgets everything between calls. "Memory" is simply the list of past messages we send along each time (lecture 5). We keep only the last 12, because a longer context makes calls slower and costs more.

```js
/** LLM-memory: what the LLM gets to see — past missions, its goals, and results. */
export class LLMMemory {
  constructor(maxEntries = 12) {
    this.entries = [];
    this.maxEntries = maxEntries;
  }

  add(role, content) {
    this.entries.push({ role, content });
    if (this.entries.length > this.maxEntries) this.entries.shift(); // forget the oldest
  }

  recent() {
    return [...this.entries]; // a copy, so callers can't change the memory by accident
  }
}
```
- `shift()` removes the first (oldest) item. This is a *sliding window*.
- `recent()` returns a copy. If the planner pushes to it, the real memory doesn't change.

**Check:** memory holds 12 entries and one more is added. Which entry disappears?

---

## Step 6: LLM-Planner + Replanner (`src/llm/planner.js`)

**Idea:** ask → validate → if invalid, **tell the LLM what was wrong** and ask again, up to 3 times. This feedback loop is a small version of *Reflexion* (lecture 9). If all 3 tries fail, we fall back to `ignore`, so the agent is never stuck because of the LLM.

```js
import { askLLM } from './client.js';
import { PLANNER_PROMPT } from './prompts.js';
import { parseGoal, validateGoal } from './goals.js';

/** LLM-Planner + Replanner: ask, check the answer, explain any error, ask again. */
export async function planGoal(memory, userText, grid, ask = askLLM, maxTries = 3) {
  const messages = [{ role: 'system', content: PLANNER_PROMPT },
    ...memory.recent(), { role: 'user', content: userText }];
  for (let i = 0; i < maxTries; i++) {
    const text = await ask(messages);
    const goal = parseGoal(text);
    const error = goal ? validateGoal(goal, grid) : 'your reply was not a JSON object';
    if (!error) return goal;
    console.log(`[llm] try ${i + 1} rejected: ${error}`);
    messages.push({ role: 'assistant', content: text });
    messages.push({ role: 'user', content: `Invalid: ${error}. Reply again with corrected JSON only.` });
  }
  return { type: 'ignore' }; // give up safely: the BDI agent keeps collecting parcels
}
```
- `ask = askLLM`: a *default parameter*. In the game it uses the real LLM; in a test you pass a fake function. That's why the simulation could run without the server.
- Message order: system rules, then memory, then the new message.
- We push the bad answer **and** the error, so the LLM sees its own mistake.

**Check:** the LLM answers `{"type":"goto","targets":[{"x":5,"y":5}]}` and (5,5) is a wall. Describe exactly what the next message list looks like.

---

## Step 7: MissionBrain, part A: receive messages without blocking (`src/llm/missionBrain.js`)

**Idea, part 1:** an LLM call takes **seconds**, and your agent moves every ~0.5 s. So `onMessage` must return **immediately** and run the LLM work in the background. We chain jobs on a promise (`this.queue`) so two messages are handled one after the other, never at the same time.

**Idea, part 2 (reflexes):** "RED LIGHT!" can't wait 3 s for the LLM, because every move during red costs points. So known signals are handled by a plain regex, with no LLM. This is the *hybrid control flow* from lecture 9: application logic for timing-critical decisions, the LLM for understanding. **Put this design decision in your report.**

```js
import { LLMMemory } from './memory.js';
import { planGoal } from './planner.js';

// Reflexes: signals that can't wait seconds for the LLM.
const RED = /^\s*red light!/i;
const GREEN = /^\s*green light!/i;

export class MissionBrain {
  /** @param {any} agent the BDI agent  @param {Function} [ask] fake LLM, for tests */
  constructor(agent, ask) {
    this.agent = agent;
    this.ask = ask;
    this.memory = new LLMMemory();
    this.queue = Promise.resolve(); // LLM jobs run one at a time, in order
  }
```
- The `^` in the regex means "at the start". The rules message ("All agents prepare to stop at red light…") contains "red light" too, but not at the start, so it doesn't trigger a pause.
- `Promise.resolve()`: an already-finished promise, used as the start of the chain.

```js
  /** Called for every chat message. Returns at once: never blocks the BDI loop. */
  onMessage(fromId, fromName, msg) {
    if (fromId === this.agent.beliefs.me.id) return; // my own message
    const text = typeof msg === 'string' ? msg : JSON.stringify(msg);
    if (RED.test(text)) { this.agent.beliefs.missions.paused = true; return; }
    if (GREEN.test(text)) { this.agent.beliefs.missions.paused = false; return; }
    this._enqueue(() => this._handle(fromId, fromName, text));
  }

  _enqueue(job) {
    this.queue = this.queue.then(job).catch((err) => console.error('[llm] failed:', err.message));
  }
```
- `_enqueue`: `.then(job)` runs the job after the previous one. `.catch` makes sure one failed LLM call (VPN down, timeout) never crashes the agent.

**Check:** two missions arrive 100 ms apart. Without the queue, what could go wrong?

---

## Step 8: MissionBrain, part B: plan, apply, report, replan

Still inside the `MissionBrain` class:

```js
  async _handle(fromId, fromName, text) {
    const { beliefs, grid } = this.agent;
    const me = beliefs.myTile;
    const userText = `State: I am at (${me.x},${me.y}), carrying ${beliefs.carrying.size} parcels, ` +
      `score ${beliefs.me.score}.\nMessage from ${fromName}: ${text}`;
    const goal = await planGoal(this.memory, userText, grid, this.ask);
    this.memory.add('user', userText);
    this.memory.add('assistant', JSON.stringify(goal));
    console.log('[llm] new goal:', JSON.stringify(goal));
    await this._apply(goal, fromId);
  }
```
- `userText` = **observations from the game + the objective**. That is the slide's definition of LLM-memory content.
- We save only the *final, valid* goal to memory, not the rejected tries, to keep memory clean.

```js
  async _apply(goal, fromId) {
    const { beliefs, grid, socket } = this.agent;
    if (goal.type === 'ignore') return;
    if (goal.type === 'answer') {
      // Tool: our code does the maths, not the LLM. Safe: validateGoal allowed only digits and + - * / ( )
      const value = Function(`"use strict"; return (${goal.expression});`)();
      await socket.emitSay(fromId, String(value));
      this.memory.add('user', `Observation: I answered ${value}.`);
      return;
    }
    if (goal.type === 'no_deliver_at') {
      for (const t of goal.targets) grid.forbidDelivery(t.x, t.y);
    }
    beliefs.missions.active.push({ ...goal, done: false });
  }
```
- `answer`: `Function(...)` turns the text into a tiny function and runs it. This would be dangerous with arbitrary text, which is exactly why Step 4 allows only numbers and operators. The result goes to the **sender** (the mission agent) with `emitSay`. QuestionAnswer.js accepts any message that equals "22".
- Every other goal is pushed to `beliefs.missions.active`. From there, the BDI agent's deliberation picks it up (Step 9).

```js
  /** Feedback from the BDI side: goes into the LLM's memory. */
  report(goal, result) {
    this.memory.add('user', `Observation: goal ${JSON.stringify(goal)} -> ${result}.`);
  }

  /** Replanner: the BDI agent keeps failing a goal, so the LLM gets to revise it. */
  replan(goal, problem) {
    goal.done = true; // drop the failing goal
    const { done, failures, ...clean } = goal;
    this._enqueue(() => this._handle('self', 'my BDI agent',
      `The goal ${JSON.stringify(clean)} failed (${problem}). Give a corrected goal, or ignore.`));
  }
}
```
- `report`: the observation loop (ReAct: Action → **Observation**).
- `replan`: the **LLM-Replanner**. When execution fails 3 times, the LLM sees the failure and can give a different goal, or give up.
- `const { done, failures, ...clean } = goal`: *destructuring*. It copies the goal without its bookkeeping fields, so the LLM sees only the goal itself.

**Check:** why is `report`/`replan` called by the BDI agent and not by the brain itself?

---

## Step 9: Teach the BDI agent to use the goals

**Idea:** the BDI side never talks to the LLM. It only reads `beliefs.missions` and turns each mission into ordinary **options with scores**, so your existing deliberation and intention revision just work.

### 9a. `beliefs.js`: store missions
At the end of the `constructor`:
```js
    /** Goals from the LLM (missions) + red-light pause flag */
    this.missions = { active: [], paused: false };
```
New methods in the class:
```js
  /** Active (not yet done) mission goals of one type. */
  missionsOf(type) {
    return this.missions.active.filter((g) => g.type === type && !g.done);
  }

  /** Tiles a mission says I must never walk on, as "x,y" strings. */
  avoidTiles() {
    const set = new Set();
    for (const g of this.missionsOf('avoid_tiles')) {
      for (const t of g.targets) set.add(`${t.x},${t.y}`);
    }
    return set;
  }
```
In `occupiedTiles()`, change `const set = new Set();` to:
```js
    const set = this.avoidTiles(); // forbidden tiles count as blocked too
```
→ pathfinding now routes around forbidden tiles **for free**, because it already avoids "blocked" tiles.

### 9b. `grid.js`: forbidden delivery tiles (scenario 6)
At the end of the `constructor`: `this.forbidden = new Set();`. Then add:
```js
  /** Mission rule: never deliver on (x,y). */
  forbidDelivery(x, y) {
    this.forbidden.add(key(x, y));
    this.deliveries = this.deliveries.filter((d) => !(d.x === x && d.y === y));
  }
```
In `isDelivery`, change the `return` to:
```js
    return type !== undefined && this.isDeliveryType(type) && !this.forbidden.has(key(x, y));
```
→ nearest-delivery search and the opportunistic drop both use `isDelivery`, so both now skip those tiles.

### 9c. `deliberation.js`: missions become options
After `const blocked = …`: `const avoid = beliefs.avoidTiles();`
In the pickup loop, after the `Infinity` check:
```js
    if (avoid.has(`${parcel.x},${parcel.y}`)) continue; // mission: never step there
```
Before the explore option (⚠️ adapt: use `decayPerStep` and `distanceMap`, see the note at the top):
```js
  // --- mission options: goals the LLM gave us --------------------------
  for (const g of beliefs.missionsOf('goto')) {
    for (const t of g.targets) {
      const steps = grid.distanceTo(me, t, blocked);
      if (steps === Infinity) continue;
      options.push({ type: 'goto', mission: g, target: t, score: (g.bonus ?? 100) - stepCost * steps });
    }
  }
  for (const g of carriedCount > 0 ? beliefs.missionsOf('deliver_at') : []) {
    for (const t of g.targets) {
      const steps = grid.distanceTo(me, t, blocked);
      if (steps === Infinity) continue;
      const score = beliefs.carriedValue() + (g.bonus ?? 100) - stepCost * steps;
      options.push({ type: 'deliver_at', mission: g, target: t, score });
    }
  }
```
- Same formula as for parcels: **bonus − cost of walking**. A 1000-pt mission naturally beats a 30-pt parcel, while a 5-pt mission at the far side of the map doesn't. No special "if mission then go" rule is needed: deliberation decides.
- `?? 100`: if the LLM forgot the bonus, assume a moderate one instead of `NaN`.
- `deliver_at` only exists while carrying something (`carriedCount > 0`).

In `sameTarget`, before `return false;`:
```js
  if (a.type === 'goto' || a.type === 'deliver_at') {
    return a.mission === b.mission && a.target.x === b.target.x && a.target.y === b.target.y;
  }
```
→ without this, `_shouldAbort` thinks the mission target vanished and aborts every step.

### 9d. `agent.js`: wire it up
Imports: `import { MissionBrain } from './llm/missionBrain.js';`
At the end of the `constructor`: `this.brain = new MissionBrain(this);`
In `init()`, replace the Step 2 log line with:
```js
    socket.onMsg((id, name, msg) => this.brain.onMessage(id, name, msg));
```
In `run()`, after the `isSettled` line:
```js
      if (this.beliefs.missions.paused) { await sleep(50); continue; } // red light
```
In `_goTo`, right after the abort check at the top of the loop:
```js
      if (this.beliefs.missions.paused) return 'aborted'; // red light: stop now
```
In `_execute`, add two cases:
```js
      case 'goto':
      case 'deliver_at': return this._doMission(option);
```
New method:
```js
  async _doMission(option) {
    const { mission, target } = option;
    const result = await this._goTo(() => target, () => this._shouldAbort(option));
    if (result === 'arrived') {
      if (mission.type === 'deliver_at') this.beliefs.onPutDown(await this._tryPutdown());
      mission.done = true; // una tantum: once is enough
      this.brain.report(mission, 'achieved');
    } else if (['unreachable', 'blocked', 'failed'].includes(result)) {
      mission.failures = (mission.failures ?? 0) + 1;
      if (mission.failures >= 3) this.brain.replan(mission, result);
    }
    return result;
  }
```
→ this is where the BDI side gives **feedback** to the LLM: `report` on success, `replan` after 3 failures.

**Check:** a `goto` mission worth 1000 is 40 steps away (cost 0.6 per step), and a 30-pt parcel is 2 steps away. Which option wins? What if the mission is worth 20?

---

## Step 10: Test, then the exercises

**Test order:**
1. `node tools/llm-hello.js` (Step 1). The real LLM answers.
2. The offline harness `tools/sim-llm-test.mjs` (Plan step 2.A): a fake LLM + fake socket.
3. Against the server with a mission running: watch the `[llm] new goal:` lines, then watch the agent go there.
4. `[llm] try 1 rejected: …` lines are **good**: they show your validator catching a bad answer. Count them for the report.

**Exercises (do them yourself, they're your best oral-exam material):**
- **Scenario 5, `deliver_exactly`**: while such a goal is active, only create the deliver option when `carrying.size === count`, skip pickup options when `carrying.size >= count`, and skip the opportunistic drop in `_goTo` unless the count matches.
- **Scenario 7, `deliver_max_value`**: `emitPutdown([ids])` can drop *selected* parcels. Pick parcels whose rewards sum to ≤ threshold.
- **Scenarios 8 and 10**: need the second agent (Plan Phases 5–6).

**What to write in the report (section "LLM agent"):**
- Architecture: LLM = interpreter → structured goal → BDI executes.
- Memory (window of 12 entries), Planner (fixed goal menu), Replanner (validation feedback + failure replan).
- The reflex vs LLM decision for red light.
- Tool use for arithmetic.
- How many LLM answers the validator rejected.
