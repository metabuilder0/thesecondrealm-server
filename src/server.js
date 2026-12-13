import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { createHub, handleMessage, handleClose, tick } from './rooms.js';
import { startPlayer0Watcher } from './player0.js';

const port = Number(process.env.MULTIPLAYER_PORT || 8787);
const certPath = process.env.MULTIPLAYER_TLS_CERT;
const keyPath = process.env.MULTIPLAYER_TLS_KEY;
const tickMs = 50;
const startBot = process.argv.includes('startbot');

const hub = createHub();

function onConnection(ws) {
  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      reject(ws);
      return;
    }
    const buffer = toUint8Array(data);
    const result = handleMessage(hub, ws, buffer, Date.now());
    if (!result.ok) reject(ws);
  });
  ws.on('close', () => handleClose(hub, ws));
  ws.on('error', () => {});
}

function reject(ws) {
  handleClose(hub, ws);
  try {
    ws.close();
  } catch {
    // Already closing.
  }
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data);
}

const tls = certPath && keyPath;
const scheme = tls ? 'wss' : 'ws';
const server = tls
  ? https.createServer({
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath),
    })
  : http.createServer();

const wss = new WebSocketServer({ server });
wss.on('connection', onConnection);
setInterval(() => tick(hub), tickMs);
if (startBot) {
  startPlayer0Watcher(hub, {
    url: `${scheme}://127.0.0.1:${port}`,
    tls: Boolean(tls),
  });
  console.log('Bot spawned');
}

server.listen(port, '0.0.0.0', () => {
  console.log(`Multiplayer server listening on ${scheme}://0.0.0.0:${port}`);
});
