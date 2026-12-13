// One Player0 websocket client per room. It walks the cube until it is
// the only player still connected, then leaves.

import WebSocket from 'ws';
import {
  VERSION,
  TYPE_WELCOME,
  TYPE_PLAYER_JOINED,
  TYPE_PLAYER_LEFT,
  encodeHello,
  encodeState,
} from './protocol.js';

export const BOUNDS_MIN = 0;
export const BOUNDS_MAX = 210000;
export const TICK_MS = 50;
export const SPEED = 2000;

const WATCH_MS = 250;
const WELCOME_GRACE_MS = 100;
const NICKNAME = 'Player0';
const AXES = ['x', 'y', 'z'];

export function advance(position, velocity, dt) {
  const next = { x: position.x, y: position.y, z: position.z };
  const nextVelocity = { x: velocity.x, y: velocity.y, z: velocity.z };
  for (const axis of AXES) {
    let value = next[axis] + nextVelocity[axis] * dt;
    let guard = 0;
    while ((value < BOUNDS_MIN || value > BOUNDS_MAX) && guard < 8) {
      if (value < BOUNDS_MIN) {
        value = BOUNDS_MIN + (BOUNDS_MIN - value);
      } else {
        value = BOUNDS_MAX - (value - BOUNDS_MAX);
      }
      nextVelocity[axis] = -nextVelocity[axis];
      guard += 1;
    }
    if (value < BOUNDS_MIN) value = BOUNDS_MIN;
    if (value > BOUNDS_MAX) value = BOUNDS_MAX;
    next[axis] = value;
  }
  return { position: next, velocity: nextVelocity };
}

// Returns true when message removes the last other player.
export function applyPresence(others, message, selfId) {
  if (!message || message.id === selfId) return false;
  if (message.type === TYPE_PLAYER_JOINED) {
    others.add(message.id);
    return false;
  }
  if (message.type === TYPE_PLAYER_LEFT) {
    others.delete(message.id);
    return others.size === 0;
  }
  return false;
}

export function startPlayer0Watcher(hub, { url, tls = false } = {}) {
  const running = new Map();

  const scan = () => {
    for (const [key, session] of running) {
      if (!hub.rooms.has(key)) {
        session.cancel();
        running.delete(key);
      }
    }
    for (const key of hub.rooms.keys()) {
      if (running.has(key)) continue;
      const parsed = parseRoomKey(key);
      if (!parsed) continue;
      const session = createSession();
      running.set(key, session);
      runSession(hub, key, parsed.universe, parsed.realmId, url, tls, session);
    }
  };

  scan();
  const timer = setInterval(scan, WATCH_MS);
  return () => {
    clearInterval(timer);
    for (const session of running.values()) session.cancel();
    running.clear();
  };
}

function createSession() {
  return {
    cancelled: false,
    abort: null,
    onWake: null,
    cancel() {
      this.cancelled = true;
      if (this.abort) this.abort();
      if (this.onWake) this.onWake();
    },
  };
}

function parseRoomKey(key) {
  const sep = key.indexOf('\0');
  if (sep <= 0 || sep === key.length - 1) return null;
  return {
    universe: key.slice(0, sep),
    realmId: key.slice(sep + 1),
  };
}

async function runSession(hub, key, universe, realmId, url, tls, session) {
  let empty = false;
  while (!session.cancelled && hub.rooms.has(key) && !empty) {
    let reason = 'disconnect';
    try {
      reason = await simulatePlayer0({
        url,
        tls,
        universe,
        realmId,
        session,
        stillActive: () => !session.cancelled && hub.rooms.has(key),
      });
    } catch (error) {
      console.error(`Player0 failed for ${universe}/${realmId}`, error);
      reason = 'disconnect';
    }
    empty = reason === 'empty';
    if (empty || session.cancelled || !hub.rooms.has(key)) return;
    await sleep(WATCH_MS, session);
  }
}

function simulatePlayer0({ url, tls, universe, realmId, session, stillActive }) {
  return new Promise((resolve) => {
    if (!stillActive()) {
      resolve('disconnect');
      return;
    }

    const ws = tls ? new WebSocket(url, { rejectUnauthorized: false }) : new WebSocket(url);
    const others = new Set();
    let position = randomPosition();
    let velocity = randomVelocity();
    let selfId = 0;
    let graceDone = false;
    let settled = false;
    let moveTimer = null;
    let graceTimer = null;

    const finish = (reason) => {
      if (settled) return;
      settled = true;
      if (moveTimer) clearInterval(moveTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (session.abort) session.abort = null;
      try {
        ws.close();
      } catch {
        // Already closing.
      }
      resolve(reason);
    };

    session.abort = () => finish('disconnect');
    ws.on('error', () => {});
    ws.on('close', () => finish('disconnect'));
    ws.on('open', () => {
      if (!stillActive()) {
        finish('disconnect');
        return;
      }
      ws.send(encodeHello({
        nickname: NICKNAME,
        guide: true,
        universe,
        realmId,
        x: position.x,
        y: position.y,
        z: position.z,
      }));
    });
    ws.on('message', (data, isBinary) => {
      if (settled || isBinary === false) return;
      const message = decodeServerMessage(data);
      if (!message) return;
      if (message.type === TYPE_WELCOME) {
        if (moveTimer) return;
        selfId = message.id;
        console.log(`Player0 joined ${universe}/${realmId}`);
        graceTimer = setTimeout(() => {
          graceDone = true;
          if (!settled && others.size === 0) {
            console.log(`Player0 left ${universe}/${realmId} after grace period`);
            finish('empty');
          }
        }, WELCOME_GRACE_MS);
        moveTimer = setInterval(() => {
          if (settled) return;
          if (!stillActive() || ws.readyState !== WebSocket.OPEN) {
            finish('disconnect');
            return;
          }
          const stepped = advance(position, velocity, TICK_MS / 1000);
          position = stepped.position;
          velocity = stepped.velocity;
          try {
            ws.send(encodeState(position));
          } catch {
            finish('disconnect');
          }
        }, TICK_MS);
        return;
      }
      const alone = applyPresence(others, message, selfId);
      if (alone && graceDone) {
        console.log(`Player0 left ${universe}/${realmId}`);
        finish('empty');
      }
    });
  });
}

function decodeServerMessage(data) {
  const bytes = toBytes(data);
  if (bytes.byteLength < 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint8(0) !== VERSION) return null;
  const type = view.getUint8(1);
  if (type !== TYPE_WELCOME && type !== TYPE_PLAYER_JOINED && type !== TYPE_PLAYER_LEFT) {
    return null;
  }
  if (type !== TYPE_PLAYER_JOINED && bytes.byteLength !== 4) return null;
  return { type, id: view.getUint16(2, true) };
}

function toBytes(data) {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

function randomPosition() {
  return {
    x: Math.random() * BOUNDS_MAX,
    y: Math.random() * BOUNDS_MAX,
    z: Math.random() * BOUNDS_MAX,
  };
}

function randomVelocity() {
  const direction = {
    x: Math.random() * 2 - 1,
    y: Math.random() * 2 - 1,
    z: Math.random() * 2 - 1,
  };
  const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
  return {
    x: (direction.x / length) * SPEED,
    y: (direction.y / length) * SPEED,
    z: (direction.z / length) * SPEED,
  };
}

function sleep(ms, session) {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      if (session.onWake === finish) session.onWake = null;
      resolve();
    }
    session.onWake = finish;
  });
}
