// Binary presence protocol, version 1. Little-endian.
// Layout is duplicated in the web client. The hex vectors in
// test/protocol.test.js and README.md are the contract.

export const VERSION = 1;

export const TYPE_HELLO = 1;
export const TYPE_STATE = 2;
export const TYPE_WELCOME = 3;
export const TYPE_PLAYER_JOINED = 4;
export const TYPE_PLAYER_LEFT = 5;
export const TYPE_SNAPSHOT = 6;

export const MAX_NICKNAME_CHARS = 24;
export const MAX_NICKNAME_BYTES = 96;
export const MAX_UNIVERSE_CHARS = 32;
export const REALM_ID_CHARS = 16;
export const MAX_COORD = 5_000_000;
export const MAX_PLAYERS_PER_ROOM = 64;
export const MAX_STATE_PER_SECOND = 30;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export function isValidNickname(nickname) {
  if (typeof nickname !== 'string') return false;
  const chars = Array.from(nickname);
  if (chars.length < 1 || chars.length > MAX_NICKNAME_CHARS) return false;
  for (const char of chars) {
    const code = char.codePointAt(0);
    if (code < 32 || code === 127) return false;
  }
  const bytes = textEncoder.encode(nickname);
  return bytes.length <= MAX_NICKNAME_BYTES;
}

export function isValidUniverse(universe) {
  return typeof universe === 'string'
    && /^[A-Za-z0-9._-]{1,32}$/.test(universe);
}

export function isValidRealmId(realmId) {
  return typeof realmId === 'string'
    && /^[0-9a-f]{16}$/.test(realmId);
}

export function isValidPosition(x, y, z) {
  return isValidCoord(x) && isValidCoord(y) && isValidCoord(z);
}

function isValidCoord(value) {
  return typeof value === 'number'
    && Number.isFinite(value)
    && Math.abs(value) <= MAX_COORD;
}

function encodeBytes(bytes) {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function writeHeader(view, type) {
  view.setUint8(0, VERSION);
  view.setUint8(1, type);
}

function readExact(bytes, view, offset, length) {
  if (offset + length > bytes.byteLength) return null;
  return bytes.subarray(offset, offset + length);
}

function decodeUtf8(bytes) {
  try {
    return textDecoder.decode(bytes);
  } catch {
    return null;
  }
}

export function encodeHello({ nickname, guide, universe, realmId, x, y, z }) {
  const nickBytes = textEncoder.encode(nickname);
  const universeBytes = textEncoder.encode(universe);
  const realmBytes = textEncoder.encode(realmId);
  const length = 2 + 1 + nickBytes.length + 1 + 1 + universeBytes.length + 1 + realmBytes.length + 12;
  const buffer = new ArrayBuffer(length);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);
  let offset = 0;
  writeHeader(view, TYPE_HELLO);
  offset = 2;
  out[offset++] = nickBytes.length;
  out.set(nickBytes, offset);
  offset += nickBytes.length;
  out[offset++] = guide ? 1 : 0;
  out[offset++] = universeBytes.length;
  out.set(universeBytes, offset);
  offset += universeBytes.length;
  out[offset++] = realmBytes.length;
  out.set(realmBytes, offset);
  offset += realmBytes.length;
  view.setFloat32(offset, x, true);
  view.setFloat32(offset + 4, y, true);
  view.setFloat32(offset + 8, z, true);
  return buffer;
}

export function encodeState({ x, y, z }) {
  const buffer = new ArrayBuffer(2 + 12);
  const view = new DataView(buffer);
  writeHeader(view, TYPE_STATE);
  view.setFloat32(2, x, true);
  view.setFloat32(6, y, true);
  view.setFloat32(10, z, true);
  return buffer;
}

export function encodeWelcome(playerId) {
  const buffer = new ArrayBuffer(4);
  const view = new DataView(buffer);
  writeHeader(view, TYPE_WELCOME);
  view.setUint16(2, playerId, true);
  return buffer;
}

export function encodePlayerJoined({ id, guide, nickname, x, y, z }) {
  const nickBytes = textEncoder.encode(nickname);
  const buffer = new ArrayBuffer(2 + 2 + 1 + 1 + nickBytes.length + 12);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);
  writeHeader(view, TYPE_PLAYER_JOINED);
  view.setUint16(2, id, true);
  let offset = 4;
  out[offset++] = guide ? 1 : 0;
  out[offset++] = nickBytes.length;
  out.set(nickBytes, offset);
  offset += nickBytes.length;
  view.setFloat32(offset, x, true);
  view.setFloat32(offset + 4, y, true);
  view.setFloat32(offset + 8, z, true);
  return buffer;
}

export function encodePlayerLeft(playerId) {
  const buffer = new ArrayBuffer(4);
  const view = new DataView(buffer);
  writeHeader(view, TYPE_PLAYER_LEFT);
  view.setUint16(2, playerId, true);
  return buffer;
}

export function encodeSnapshot(players) {
  const buffer = new ArrayBuffer(4 + players.length * 14);
  const view = new DataView(buffer);
  writeHeader(view, TYPE_SNAPSHOT);
  view.setUint16(2, players.length, true);
  let offset = 4;
  for (const player of players) {
    view.setUint16(offset, player.id, true);
    view.setFloat32(offset + 2, player.x, true);
    view.setFloat32(offset + 6, player.y, true);
    view.setFloat32(offset + 10, player.z, true);
    offset += 14;
  }
  return buffer;
}

export function decodeClientMessage(buffer) {
  const bytes = encodeBytes(buffer);
  if (bytes.byteLength < 2) return { ok: false, reason: 'short' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(0);
  if (version !== VERSION) return { ok: false, reason: 'version' };
  const type = view.getUint8(1);
  if (type === TYPE_HELLO) return decodeHello(bytes, view);
  if (type === TYPE_STATE) return decodeState(bytes, view);
  return { ok: false, reason: 'type' };
}

function decodeHello(bytes, view) {
  let offset = 2;
  if (offset >= bytes.byteLength) return { ok: false, reason: 'short' };
  const nickLength = view.getUint8(offset++);
  if (nickLength < 1 || nickLength > MAX_NICKNAME_BYTES) {
    return { ok: false, reason: 'nickname' };
  }
  const nickBytes = readExact(bytes, view, offset, nickLength);
  if (!nickBytes) return { ok: false, reason: 'short' };
  offset += nickLength;
  const nickname = decodeUtf8(nickBytes);
  if (!isValidNickname(nickname)) return { ok: false, reason: 'nickname' };

  if (offset + 2 > bytes.byteLength) return { ok: false, reason: 'short' };
  const guideByte = view.getUint8(offset++);
  if (guideByte !== 0 && guideByte !== 1) return { ok: false, reason: 'guidemode' };
  const universeLength = view.getUint8(offset++);
  if (universeLength < 1 || universeLength > MAX_UNIVERSE_CHARS) {
    return { ok: false, reason: 'universe' };
  }
  const universeBytes = readExact(bytes, view, offset, universeLength);
  if (!universeBytes) return { ok: false, reason: 'short' };
  offset += universeLength;
  const universe = decodeUtf8(universeBytes);
  if (!isValidUniverse(universe)) return { ok: false, reason: 'universe' };

  if (offset >= bytes.byteLength) return { ok: false, reason: 'short' };
  const realmLength = view.getUint8(offset++);
  if (realmLength !== REALM_ID_CHARS) return { ok: false, reason: 'realm' };
  const realmBytes = readExact(bytes, view, offset, realmLength);
  if (!realmBytes) return { ok: false, reason: 'short' };
  offset += realmLength;
  const realmId = decodeUtf8(realmBytes);
  if (!isValidRealmId(realmId)) return { ok: false, reason: 'realm' };

  if (offset + 12 !== bytes.byteLength) return { ok: false, reason: 'short' };
  const x = view.getFloat32(offset, true);
  const y = view.getFloat32(offset + 4, true);
  const z = view.getFloat32(offset + 8, true);
  if (!isValidPosition(x, y, z)) return { ok: false, reason: 'position' };

  return {
    ok: true,
    message: {
      type: TYPE_HELLO,
      nickname,
      guide: guideByte === 1,
      universe,
      realmId,
      x,
      y,
      z,
    },
  };
}

function decodeState(bytes, view) {
  if (bytes.byteLength !== 14) return { ok: false, reason: 'short' };
  const x = view.getFloat32(2, true);
  const y = view.getFloat32(6, true);
  const z = view.getFloat32(10, true);
  if (!isValidPosition(x, y, z)) return { ok: false, reason: 'position' };
  return { ok: true, message: { type: TYPE_STATE, x, y, z } };
}
