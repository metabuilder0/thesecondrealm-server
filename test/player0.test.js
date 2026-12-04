import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import {
  TYPE_PLAYER_JOINED,
  TYPE_PLAYER_LEFT,
  TYPE_SNAPSHOT,
  encodeHello,
} from '../src/protocol.js';
import { createHub, handleClose, handleMessage, roomKey, tick } from '../src/rooms.js';
import {
  BOUNDS_MAX,
  BOUNDS_MIN,
  SPEED,
  TICK_MS,
  advance,
  applyPresence,
  startPlayer0Watcher,
} from '../src/player0.js';

const DT = TICK_MS / 1000;

function inside(position) {
  for (const value of [position.x, position.y, position.z]) {
    assert.ok(value >= BOUNDS_MIN);
    assert.ok(value <= BOUNDS_MAX);
  }
}

describe('player0 movement', () => {
  it('moves on every tick and bounces off a face', () => {
    const dt = DT;
    const bounced = advance(
      { x: BOUNDS_MAX, y: 10, z: 20 },
      { x: SPEED, y: 0, z: 0 },
      dt,
    );
    const overshoot = SPEED * dt;
    assert.ok(Math.abs(bounced.position.x - (BOUNDS_MAX - overshoot)) < 1e-3);
    assert.ok(Math.abs(bounced.velocity.x + SPEED) < 1e-6);
    assert.equal(bounced.position.y, 10);
    inside(bounced.position);

    const fromMin = advance(
      { x: BOUNDS_MIN, y: 10, z: BOUNDS_MAX },
      { x: -SPEED, y: SPEED, z: SPEED },
      dt,
    );
    assert.ok(fromMin.position.x > BOUNDS_MIN);
    assert.ok(fromMin.velocity.x > 0);
    assert.ok(fromMin.velocity.z < 0);
    inside(fromMin.position);

    let position = { x: 1000, y: 2000, z: 3000 };
    let velocity = { x: SPEED, y: -SPEED, z: SPEED / 2 };
    for (let step = 0; step < 10; step += 1) {
      const previous = position;
      const stepped = advance(position, velocity, dt);
      assert.notDeepEqual(stepped.position, previous);
      inside(stepped.position);
      position = stepped.position;
      velocity = stepped.velocity;
    }
  });
});

describe('player0 presence', () => {
  it('stops only when the last other player leaves', () => {
    const others = new Set();
    const selfId = 1;
    assert.equal(applyPresence(others, { type: TYPE_PLAYER_JOINED, id: 4 }, selfId), false);
    assert.equal(applyPresence(others, { type: TYPE_PLAYER_JOINED, id: 9 }, selfId), false);
    assert.equal(applyPresence(others, { type: TYPE_PLAYER_LEFT, id: selfId }, selfId), false);
    assert.equal(others.has(4), true);
    assert.equal(applyPresence(others, { type: TYPE_PLAYER_LEFT, id: 4 }, selfId), false);
    assert.equal(others.has(9), true);
    assert.equal(applyPresence(others, { type: TYPE_PLAYER_LEFT, id: 9 }, selfId), true);
    assert.equal(others.size, 0);
  });
});

function hello(nickname) {
  return encodeHello({
    nickname,
    guide: false,
    universe: 'default',
    realmId: '0123456789abcdef',
    x: 10,
    y: 20,
    z: 30,
  });
}

function joinedPlayer(buffer) {
  if (buffer[1] !== TYPE_PLAYER_JOINED) return null;
  const nickLength = buffer[5];
  return {
    id: buffer.readUInt16LE(2),
    nickname: buffer.subarray(6, 6 + nickLength).toString('utf8'),
  };
}

function parseSnapshot(buffer) {
  if (buffer[1] !== TYPE_SNAPSHOT) return null;
  const count = buffer.readUInt16LE(2);
  const players = [];
  let offset = 4;
  for (let i = 0; i < count; i += 1) {
    players.push({
      id: buffer.readUInt16LE(offset),
      x: buffer.readFloatLE(offset + 2),
      y: buffer.readFloatLE(offset + 6),
      z: buffer.readFloatLE(offset + 10),
    });
    offset += 14;
  }
  return players;
}

function waitFor(label, predicate, timeoutMs = 2000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      let ready = false;
      try {
        ready = predicate();
      } catch (error) {
        clearInterval(timer);
        reject(error);
        return;
      }
      if (ready) {
        clearInterval(timer);
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`timed out waiting for ${label}`));
      }
    }, 20);
  });
}

describe('player0 session', () => {
  it('walks a new room until no other player remains', async () => {
    const hub = createHub();
    const key = roomKey('default', '0123456789abcdef');
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws) => {
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          ws.close();
          return;
        }
        const result = handleMessage(hub, ws, data, Date.now());
        if (!result.ok) ws.close();
      });
      ws.on('close', () => handleClose(hub, ws));
      ws.on('error', () => {});
    });

    let stop = () => {};
    let tickTimer = null;
    const clients = [];

    try {
      await new Promise((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      const { port } = server.address();
      const url = `ws://127.0.0.1:${port}`;
      tickTimer = setInterval(() => tick(hub), 50);
      stop = startPlayer0Watcher(hub, { url });

      const ada = await openClient(url);
      clients.push(ada.ws);
      ada.ws.send(hello('Ada'));

      await waitFor('Player0 join', () => (
        ada.messages.some((buffer) => joinedPlayer(buffer)?.nickname === 'Player0')
      ));
      const player0Id = ada.messages
        .map(joinedPlayer)
        .find((player) => player?.nickname === 'Player0').id;

      await waitFor('Player0 movement', () => {
        const samples = [];
        for (const buffer of ada.messages) {
          const players = parseSnapshot(buffer);
          const player = players?.find((entry) => entry.id === player0Id);
          if (!player) continue;
          inside(player);
          samples.push(player);
        }
        if (samples.length < 2) return false;
        const first = samples[0];
        return samples.some((sample) => (
          sample.x !== first.x || sample.y !== first.y || sample.z !== first.z
        ));
      });

      const bea = await openClient(url);
      clients.push(bea.ws);
      bea.ws.send(hello('Bea'));
      await waitFor('Bea in the room', () => {
        const room = hub.rooms.get(key);
        if (!room) return false;
        const names = [...room.players.values()].map((player) => player.nickname);
        return names.includes('Ada') && names.includes('Bea') && names.includes('Player0');
      });

      ada.ws.close();
      await waitFor('Ada gone and Player0 still present', () => {
        const room = hub.rooms.get(key);
        if (!room) return false;
        const names = [...room.players.values()].map((player) => player.nickname);
        return !names.includes('Ada') && names.includes('Bea') && names.includes('Player0');
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const staying = [...hub.rooms.get(key).players.values()].map((player) => player.nickname);
      assert.ok(staying.includes('Player0'));
      assert.ok(staying.includes('Bea'));

      bea.ws.close();
      await waitFor('empty room removed', () => !hub.rooms.has(key));
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(hub.rooms.has(key), false);
    } finally {
      stop();
      if (tickTimer) clearInterval(tickTimer);
      for (const ws of clients) {
        ws.on('error', () => {});
        try {
          ws.terminate();
        } catch {
          // Already closed.
        }
      }
      for (const ws of wss.clients) {
        try {
          ws.terminate();
        } catch {
          // Already closed.
        }
      }
      await new Promise((resolve) => wss.close(() => resolve()));
      if (server.listening) {
        await new Promise((resolve) => server.close(() => resolve()));
      }
    }
  });
});

function openClient(url) {
  const ws = new WebSocket(url);
  const messages = [];
  ws.on('message', (data) => {
    messages.push(Buffer.from(data));
  });
  ws.on('error', () => {});
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}
