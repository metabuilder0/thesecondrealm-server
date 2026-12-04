import {
  TYPE_HELLO,
  TYPE_STATE,
  MAX_PLAYERS_PER_ROOM,
  MAX_STATE_PER_SECOND,
  decodeClientMessage,
  encodeWelcome,
  encodePlayerJoined,
  encodePlayerLeft,
  encodeSnapshot,
} from './protocol.js';

const STATE_WINDOW_MS = 1000;

export function createHub() {
  return {
    rooms: new Map(),
    nextId: 1,
  };
}

export function roomKey(universe, realmId) {
  return `${universe}\0${realmId}`;
}

export function handleMessage(hub, ws, buffer, now) {
  const decoded = decodeClientMessage(buffer);
  if (!decoded.ok) return decoded;
  if (decoded.message.type === TYPE_HELLO) {
    return joinRoom(hub, ws, decoded.message);
  }
  return updateState(hub, ws, decoded.message, now);
}

export function handleClose(hub, ws) {
  const meta = ws.multiplayer;
  if (!meta) return;
  ws.multiplayer = null;
  const room = hub.rooms.get(meta.roomKey);
  if (!room || !room.players.has(meta.id)) return;
  room.players.delete(meta.id);
  const left = encodePlayerLeft(meta.id);
  broadcast(room, left);
  if (room.players.size === 0) {
    hub.rooms.delete(meta.roomKey);
  } else {
    room.dirty = true;
  }
}

export function tick(hub) {
  for (const room of hub.rooms.values()) {
    if (!room.dirty || room.players.size === 0) continue;
    const players = [];
    for (const player of room.players.values()) {
      players.push({ id: player.id, x: player.x, y: player.y, z: player.z });
    }
    const snapshot = encodeSnapshot(players);
    broadcast(room, snapshot);
    room.dirty = false;
  }
}

function joinRoom(hub, ws, hello) {
  if (ws.multiplayer) return { ok: false, reason: 'hello' };
  const key = roomKey(hello.universe, hello.realmId);
  let room = hub.rooms.get(key);
  if (!room) {
    room = { key, players: new Map(), dirty: false };
    hub.rooms.set(key, room);
  }
  if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
    return { ok: false, reason: 'full' };
  }
  const id = allocateId(hub);
  const player = {
    id,
    nickname: hello.nickname,
    guide: hello.guide,
    x: hello.x,
    y: hello.y,
    z: hello.z,
    ws,
    stateTimes: [],
  };
  ws.multiplayer = { id, roomKey: key };
  const others = [...room.players.values()];
  room.players.set(id, player);
  room.dirty = true;

  send(ws, encodeWelcome(id));
  for (const other of others) {
    send(ws, encodePlayerJoined(other));
  }
  const joined = encodePlayerJoined(player);
  for (const other of others) {
    send(other.ws, joined);
  }
  return { ok: true };
}

function updateState(hub, ws, state, now) {
  const meta = ws.multiplayer;
  if (!meta) return { ok: false, reason: 'hello' };
  const room = hub.rooms.get(meta.roomKey);
  const player = room && room.players.get(meta.id);
  if (!player) return { ok: false, reason: 'hello' };

  player.stateTimes.push(now);
  const recent = player.stateTimes.filter((time) => now - time < STATE_WINDOW_MS);
  player.stateTimes = recent;
  if (recent.length > MAX_STATE_PER_SECOND) {
    return { ok: false, reason: 'rate' };
  }

  player.x = state.x;
  player.y = state.y;
  player.z = state.z;
  room.dirty = true;
  return { ok: true };
}

function allocateId(hub) {
  const id = hub.nextId;
  hub.nextId = hub.nextId >= 65535 ? 1 : hub.nextId + 1;
  return id;
}

function broadcast(room, buffer) {
  for (const player of room.players.values()) {
    send(player.ws, buffer);
  }
}

function send(ws, buffer) {
  try {
    ws.send(buffer);
  } catch {
    // The close handler removes the player.
  }
}
