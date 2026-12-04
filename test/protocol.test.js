import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decodeClientMessage,
  encodeHello,
  encodePlayerJoined,
  encodePlayerLeft,
  encodeSnapshot,
  encodeState,
  encodeWelcome,
  TYPE_HELLO,
  TYPE_STATE,
} from '../src/protocol.js';

// Contract vectors shared with README.md. Little-endian float32.
const HELLO_HEX = '010103416461010764656661756c7410303132333435363738396162636465660000c03f0000204000006040';
const STATE_HEX = '01020000c03f0000204000006040';
const WELCOME_HEX = '01030700';
const JOINED_HEX = '0104070001034164610000c03f0000204000006040';
const LEFT_HEX = '01050700';
const SNAPSHOT_HEX = '0106010007000000c03f0000204000006040';

const SAMPLE = {
  nickname: 'Ada',
  guide: true,
  universe: 'default',
  realmId: '0123456789abcdef',
  x: 1.5,
  y: 2.5,
  z: 3.5,
};

function hex(buffer) {
  return Buffer.from(buffer).toString('hex');
}

describe('protocol vectors', () => {
  it('encodes HELLO', () => {
    assert.equal(hex(encodeHello(SAMPLE)), HELLO_HEX);
  });

  it('decodes the HELLO vector', () => {
    const decoded = decodeClientMessage(Buffer.from(HELLO_HEX, 'hex'));
    assert.equal(decoded.ok, true);
    assert.deepEqual(decoded.message, { type: TYPE_HELLO, ...SAMPLE });
  });

  it('encodes STATE', () => {
    assert.equal(hex(encodeState(SAMPLE)), STATE_HEX);
    const decoded = decodeClientMessage(Buffer.from(STATE_HEX, 'hex'));
    assert.equal(decoded.ok, true);
    assert.deepEqual(decoded.message, {
      type: TYPE_STATE,
      x: SAMPLE.x,
      y: SAMPLE.y,
      z: SAMPLE.z,
    });
  });

  it('encodes server messages', () => {
    assert.equal(hex(encodeWelcome(7)), WELCOME_HEX);
    assert.equal(hex(encodePlayerJoined({ id: 7, ...SAMPLE })), JOINED_HEX);
    assert.equal(hex(encodePlayerLeft(7)), LEFT_HEX);
    assert.equal(hex(encodeSnapshot([{ id: 7, x: 1.5, y: 2.5, z: 3.5 }])), SNAPSHOT_HEX);
  });
});

describe('protocol rejection', () => {
  it('rejects a truncated HELLO', () => {
    const decoded = decodeClientMessage(Buffer.from(HELLO_HEX, 'hex').subarray(0, 8));
    assert.equal(decoded.ok, false);
  });

  it('rejects an unknown version', () => {
    const bytes = Buffer.from(HELLO_HEX, 'hex');
    bytes[0] = 2;
    assert.equal(decodeClientMessage(bytes).ok, false);
  });

  it('rejects a non-finite coordinate', () => {
    const buffer = encodeState({ x: Number.POSITIVE_INFINITY, y: 0, z: 0 });
    assert.equal(decodeClientMessage(buffer).ok, false);
  });

  it('rejects a coordinate past the world bound', () => {
    const buffer = encodeState({ x: 5_000_001, y: 0, z: 0 });
    assert.equal(decodeClientMessage(buffer).ok, false);
  });

  it('rejects a nickname with a control character', () => {
    const buffer = encodeHello({ ...SAMPLE, nickname: 'Ada\n' });
    assert.equal(decodeClientMessage(buffer).ok, false);
  });

  it('rejects a malformed realm id', () => {
    const buffer = encodeHello({ ...SAMPLE, realmId: '0123456789abcdeg' });
    assert.equal(decodeClientMessage(buffer).ok, false);
  });
});
