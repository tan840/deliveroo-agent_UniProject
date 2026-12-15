/**
 * grid.js — the map, and pathfinding over it.
 *
 * This is the PLAN half of the pipeline's foundation: given where I am and
 * where I want to be, it returns the list of moves to get there.
 *
 * The important subtlety for the MEDIUM scenario is one-way tiles. The map can
 * contain arrow tiles ( ← ↑ → ↓ ). Per the challenge rules, an arrow tile
 * "cannot be entered from the neighbour indicated by the arrow" — i.e. you may
 * not enter it moving in the direction OPPOSITE to the arrow. So an ↑ tile
 * cannot be entered by moving DOWN into it (you can't come from the tile above).
 *
 * That makes the map a DIRECTED graph: an edge A -> B can exist while B -> A
 * does not. A naive undirected BFS would happily plan a path the server then
 * refuses to walk, and the agent would get stuck. The BFS below respects the
 * arrow constraint on every destination tile.
 */

/**
 * Coordinate convention (from the Deliveroo.js slides):
 *   right: x+1,  left: x-1,  up: y+1,  down: y-1
 * so "up" INCREASES y. Keep that straight or every path is upside-down.
 */
const DIRECTIONS = [
  { dir: 'right', dx: +1, dy: 0 },
  { dir: 'left', dx: -1, dy: 0 },
  { dir: 'up', dx: 0, dy: +1 },
  { dir: 'down', dx: 0, dy: -1 },
];

// Each arrow tile can ONLY be entered by moving in the arrow's own direction.
const ARROW_DIR = { '↑': 'up', '↓': 'down', '→': 'right', '←': 'left' };

const key = (x, y) => `${x},${y}`;

/** A tile's type as a string. Older servers send a `delivery` flag instead. */
const tileType = (t) => String(t.type ?? (t.delivery ? '2' : '3'));

export class Grid {
  constructor() {
    /** @type {Map<string,string>} "x,y" -> tile type */
    this.tiles = new Map();
    this.width = 0;
    this.height = 0;
    /** @type {{x:number,y:number}[]} delivery tiles, cached for speed */
    this.deliveries = [];
    /** @type {{x:number,y:number}[]} spawner tiles, used as explore targets */
    this.spawners = [];
    /** @type {Map<string,number>} "x,y" -> steps to the nearest delivery tile */
    this.deliveryDist = new Map();
    /** @type {{x:number,y:number}|null} spawner closest to all other spawners */
    this.waitSpot = null;
  }

  /**
   * Build the grid from the server's map event.
   * @param {number} width
   * @param {number} height
   * @param {Array<{x:number,y:number,type?:string,delivery?:boolean}>} tiles
   */
  loadMap(width, height, tiles) {
    this.width = width;
    this.height = height;
    this.tiles.clear();
    for (const t of tiles || []) this.tiles.set(key(t.x, t.y), tileType(t));
    this._rebuild();
  }

  /**
   * One tile changed during the game (server 'tile' event, e.g. an admin
   * edited the map). Update it and recompute everything derived from tiles.
   * @param {{x:number,y:number,type?:string,delivery?:boolean}} tile
   */
  updateTile(tile) {
    const k = key(tile.x, tile.y);
    const type = tileType(tile);
    if (this.tiles.get(k) === type) return; // nothing really changed
    this.tiles.set(k, type);
    this._rebuild();
  }

  /**
   * Recompute the lists and tables that depend on the tiles. Done when the
   * map loads or a tile changes, NOT on every decision (that keeps it fast).
   */
  _rebuild() {
    this.deliveries = [];
    this.spawners = [];
    for (const [k, type] of this.tiles) {
      const [x, y] = k.split(',').map(Number);
      if (this.isDeliveryType(type)) this.deliveries.push({ x, y });
      if (type === '1') this.spawners.push({ x, y });
    }
    this._computeDeliveryDistances();
    this._computeWaitSpot();
  }

  /**
   * For every tile, the number of steps to the nearest delivery tile.
   * Trick: search BACKWARDS, starting from all delivery tiles at once. Moving
   * backwards from B we find every A that has a legal move A -> B (this keeps
   * the one-way arrow rule correct).
   */
  _computeDeliveryDistances() {
    this.deliveryDist = new Map();
    const queue = [];
    for (const d of this.deliveries) {
      this.deliveryDist.set(key(d.x, d.y), 0);
      queue.push(d);
    }
    for (let head = 0; head < queue.length; head++) {
      const b = queue[head];
      const steps = this.deliveryDist.get(key(b.x, b.y));
      for (const { dir, dx, dy } of DIRECTIONS) {
        const ax = b.x - dx;
        const ay = b.y - dy;
        if (this.deliveryDist.has(key(ax, ay))) continue;
        if (!this.isWalkable(ax, ay) || !this.canEnter(b.x, b.y, dir)) continue;
        this.deliveryDist.set(key(ax, ay), steps + 1);
        queue.push({ x: ax, y: ay });
      }
    }
  }

  /** Steps from (x,y) to the nearest delivery tile (Infinity if impossible). */
  deliveryDistance(x, y) {
    return this.deliveryDist.get(key(x, y)) ?? Infinity;
  }

  /**
   * The best place to wait when the whole map is visible and no parcel exists:
   * the spawner with the smallest total distance to all other spawners.
   */
  _computeWaitSpot() {
    this.waitSpot = null;
    let bestTotal = Infinity;
    for (const s of this.spawners) {
      const dist = this.distanceMap(s);
      let total = 0;
      for (const o of this.spawners) total += dist.get(key(o.x, o.y)) ?? 1000;
      if (total < bestTotal) {
        bestTotal = total;
        this.waitSpot = s;
      }
    }
  }

  isDeliveryType(type) {
    return type === '2' || type === '9'; // '9' = double delivery
  }

  typeAt(x, y) {
    return this.tiles.get(key(x, y));
  }

  /**
   * A tile is walkable if it exists and is not a wall ('0'). Arrow tiles and
   * delivery/spawn/base tiles are all walkable; the direction constraint is
   * applied separately in canEnter().
   */
  isWalkable(x, y) {
    const type = this.tiles.get(key(x, y));
    return type !== undefined && type !== '0';
  }

  isDelivery(x, y) {
    const type = this.tiles.get(key(x, y));
    return type !== undefined && this.isDeliveryType(type);
  }

  /**
   * May I step onto (x,y) while moving in `dir`?  Checks walkability and the
   * one-way arrow rule on the DESTINATION tile.
   */
  canEnter(x, y, dir) {
    const type = this.tiles.get(key(x, y));
    if (type === undefined || type === '0') return false;
    const required = ARROW_DIR[type];
    return required === undefined || required === dir;
  }

  /**
   * Breadth-first search from `start` to the first tile satisfying `isGoal`.
   * Returns the path as a list of steps { x, y, dir } where `dir` is the move
   * that arrives on that tile; the start tile is NOT included. Returns null if
   * no path exists.
   *
   * @param {{x:number,y:number}} start
   * @param {(x:number,y:number)=>boolean} isGoal
   * @param {Set<string>} [blocked] tiles to avoid (e.g. other agents right now).
   *        These are treated as temporarily impassable. The start/goal are
   *        never blocked by this set.
   */
  bfs(start, isGoal, blocked = new Set()) {
    const sx = Math.round(start.x);
    const sy = Math.round(start.y);
    if (isGoal(sx, sy)) return []; // already there

    // cameFrom: "x,y" -> the tile we came from and the move we made. Storing
    // only this (instead of copying the whole path at every tile) keeps BFS fast.
    /** @type {Map<string, {x:number,y:number,dir:string}|null>} */
    const cameFrom = new Map([[key(sx, sy), null]]);
    const queue = [{ x: sx, y: sy }];

    // `head` walks along the array: faster than queue.shift() on long queues.
    for (let head = 0; head < queue.length; head++) {
      const node = queue[head];
      for (const { dir, dx, dy } of DIRECTIONS) {
        const nx = node.x + dx;
        const ny = node.y + dy;
        const k = key(nx, ny);
        if (cameFrom.has(k)) continue;
        if (!this.canEnter(nx, ny, dir)) continue;

        const goal = isGoal(nx, ny);
        // A blocked tile may be passed through only if it is the goal itself
        // (e.g. we must reach a parcel another agent happens to be standing on).
        if (blocked.has(k) && !goal) continue;

        cameFrom.set(k, { x: node.x, y: node.y, dir });
        if (goal) return this._buildPath(cameFrom, nx, ny);
        queue.push({ x: nx, y: ny });
      }
    }
    return null; // unreachable
  }

  /** Walk the cameFrom links back from (x,y) to the start, then reverse. */
  _buildPath(cameFrom, x, y) {
    const path = [];
    let link = cameFrom.get(key(x, y));
    while (link) {
      path.push({ x, y, dir: link.dir });
      x = link.x;
      y = link.y;
      link = cameFrom.get(key(x, y));
    }
    return path.reverse();
  }

  /**
   * ONE search that gives the distance from `start` to EVERY reachable tile.
   * Deliberation uses this so that "how far is parcel X?" becomes a lookup
   * instead of a separate BFS per parcel. Blocked tiles get a distance (you
   * can reach them as a goal) but the search does not continue through them.
   * @returns {Map<string,number>} "x,y" -> steps
   */
  distanceMap(start, blocked = new Set()) {
    const sx = Math.round(start.x);
    const sy = Math.round(start.y);
    const dist = new Map([[key(sx, sy), 0]]);
    const queue = [{ x: sx, y: sy }];
    for (let head = 0; head < queue.length; head++) {
      const node = queue[head];
      const steps = dist.get(key(node.x, node.y));
      for (const { dir, dx, dy } of DIRECTIONS) {
        const nx = node.x + dx;
        const ny = node.y + dy;
        const k = key(nx, ny);
        if (dist.has(k) || !this.canEnter(nx, ny, dir)) continue;
        dist.set(k, steps + 1);
        if (!blocked.has(k)) queue.push({ x: nx, y: ny });
      }
    }
    return dist;
  }

  /** Path to one exact tile. */
  pathTo(start, target, blocked) {
    return this.bfs(start, (x, y) => x === target.x && y === target.y, blocked);
  }

  get ready() {
    return this.tiles.size > 0;
  }
}
