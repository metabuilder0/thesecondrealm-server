# thesecondrealm-server

Presence relay server for The Second Realm. Clients send their position in binary over WebSocket. The server validates messages and broadcasts the room state 20 times per second.

A room is the pair (`multiplayer_universe_name`, `realm_id`). Two universes on the same realm do not see each other.

## Run

```bash
npm install
npm start
```

The server listens on `ws://0.0.0.0:8787`. The application page is served over HTTPS, and the browser blocks a `ws://` WebSocket from that page. For `wss://`, provide a certificate:

```bash
MULTIPLAYER_TLS_CERT=./cert.pem MULTIPLAYER_TLS_KEY=./key.pem npm start
```

`MULTIPLAYER_PORT` changes the port (default `8787`).

## Protocol

Every message starts with `uint8 version` (`1`), then `uint8 type`. Integers and `float32` values are little-endian. A string is a `uint8` byte length, then UTF-8.

| Type | Name | Direction | Payload |
| --- | --- | --- | --- |
| 1 | HELLO | client → server | nickname, guidemode, universe, realm id, x, y, z |
| 2 | STATE | client → server | x, y, z |
| 3 | WELCOME | server → client | local id (`uint16`) |
| 4 | PLAYER_JOINED | server → others | id, guidemode, nickname, x, y, z |
| 5 | PLAYER_LEFT | server → others | id |
| 6 | SNAPSHOT | server → room | `uint16` count, then id + x, y, z |

The server closes the socket if the message is truncated, the version is unknown, the nickname is outside 1 to 24 characters (or contains a control character), the universe does not match `[A-Za-z0-9._-]{1,32}`, the realm id is not 16 hexadecimal characters, a coordinate is not finite or exceeds 5,000,000 in absolute value, the room exceeds 64 players, or the client sends more than 30 STATE messages per second.

HELLO vector (nickname `Ada`, guide, universe `default`, realm `0123456789abcdef`, position 1.5 / 2.5 / 3.5):

```text
010103416461010764656661756c7410303132333435363738396162636465660000c03f0000204000006040
```

## Tests

```bash
npm test
```
