import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeHello, encodeState, MAX_PLAYERS_PER_ROOM } from '../src/protocol.js';
import { createHub, handleClose, handleMessage, tick } from '../src/rooms.js';

function socket() {
  return {
    multiplayer: null,
    sent: [],
    closed: false,
    send(buffer) {
      this.sent.push(Buffer.from(buffer));
    },
    close() {
      this.closed = true;
    },
  };
}

function hello(overrides = {}) {
  return encodeHello({
    nickname: 'Ada',
    guide: false,
    universe: 'default',
    realmId: '0123456789abcdef',
    x: 10,
    y: 20,
    z: 30,
    ...overrides,
  });
}

function messages(ws) {
  return ws.sent.map((buffer) => buffer[1]);
}

describe('rooms', () => {
  it('isolates players by universe and realm', () => {
    const hub = createHub();
    const ada = socket();
    const guide = socket();
    const otherRealm = socket();

    assert.equal(handleMessage(hub, ada, hello(), 0).ok, true);
    assert.equal(handleMessage(hub, guide, hello({
      nickname: 'Bea',
      guide: true,
      universe: 'museum',
    }), 0).ok, true);
    assert.equal(handleMessage(hub, otherRealm, hello({
      nickname: 'Cam',
      realmId: 'fedcba9876543210',
    }), 0).ok, true);

    assert.equal(hub.rooms.size, 3);
    assert.deepEqual(messages(ada), [3]);
    assert.deepEqual(messages(guide), [3]);
    assert.deepEqual(messages(otherRealm), [3]);
  });

  it('tells the newcomer about players already in the room', () => {
    const hub = createHub();
    const ada = socket();
    const bea = socket();
    handleMessage(hub, ada, hello(), 0);
    handleMessage(hub, bea, hello({ nickname: 'Bea', x: 4, y: 5, z: 6 }), 0);

    assert.deepEqual(messages(ada), [3, 4]);
    assert.deepEqual(messages(bea), [3, 4]);
    assert.equal(ada.sent.length, 2);
    assert.equal(bea.sent[0].readUInt16LE(2), 2);
  });

  it('broadcasts a snapshot only after a position change', () => {
    const hub = createHub();
    const ada = socket();
    const bea = socket();
    handleMessage(hub, ada, hello(), 0);
    handleMessage(hub, bea, hello({ nickname: 'Bea' }), 0);
    ada.sent.length = 0;
    bea.sent.length = 0;

    tick(hub);
    assert.equal(ada.sent.length, 1);
    assert.equal(ada.sent[0][1], 6);
    assert.equal(ada.sent[0].readUInt16LE(2), 2);

    ada.sent.length = 0;
    bea.sent.length = 0;
    tick(hub);
    assert.equal(ada.sent.length, 0);

    handleMessage(hub, ada, encodeState({ x: 80, y: 20, z: 30 }), 10);
    tick(hub);
    assert.equal(bea.sent[0][1], 6);
    assert.equal(bea.sent[0].readFloatLE(6), 80);
  });

  it('removes a player and tells the room', () => {
    const hub = createHub();
    const ada = socket();
    const bea = socket();
    handleMessage(hub, ada, hello(), 0);
    handleMessage(hub, bea, hello({ nickname: 'Bea' }), 0);
    bea.sent.length = 0;
    handleClose(hub, ada);
    assert.equal(bea.sent[0][1], 5);
    assert.equal(bea.sent[0].readUInt16LE(2), 1);
    assert.equal(hub.rooms.size, 1);
    handleClose(hub, bea);
    assert.equal(hub.rooms.size, 0);
  });

  it('closes the socket when a coordinate is not finite', () => {
    const hub = createHub();
    const ada = socket();
    handleMessage(hub, ada, hello(), 0);
    const result = handleMessage(
      hub,
      ada,
      encodeState({ x: Number.POSITIVE_INFINITY, y: 0, z: 0 }),
      10,
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'position');
  });

  it('rejects a player who exceeds 30 state messages per second', () => {
    const hub = createHub();
    const ada = socket();
    handleMessage(hub, ada, hello(), 0);
    let last = null;
    for (let i = 0; i < 31; i++) {
      last = handleMessage(hub, ada, encodeState({ x: i, y: 0, z: 0 }), 1000);
    }
    assert.equal(last.ok, false);
    assert.equal(last.reason, 'rate');
  });

  it('rejects a room past the player cap', () => {
    const hub = createHub();
    for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i++) {
      const result = handleMessage(hub, socket(), hello({ nickname: `P${i}` }), 0);
      assert.equal(result.ok, true);
    }
    const overflow = handleMessage(hub, socket(), hello({ nickname: 'Over' }), 0);
    assert.equal(overflow.ok, false);
    assert.equal(overflow.reason, 'full');
  });
});
