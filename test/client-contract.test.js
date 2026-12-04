import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeHello } from '../../thesecondrealm/js/modules/multiplayer/protocol.js';
import { encodeHello as encodeServerHello } from '../src/protocol.js';

const SAMPLE = {
  nickname: 'Ada',
  guide: true,
  universe: 'default',
  realmId: '0123456789abcdef',
  x: 1.5,
  y: 2.5,
  z: 3.5,
};

const HELLO_HEX = '010103416461010764656661756c7410303132333435363738396162636465660000c03f0000204000006040';

describe('client contract', () => {
  it('encodes the same HELLO vector as the server', () => {
    const client = Buffer.from(encodeHello(SAMPLE)).toString('hex');
    const server = Buffer.from(encodeServerHello(SAMPLE)).toString('hex');
    assert.equal(client, HELLO_HEX);
    assert.equal(client, server);
  });
});
