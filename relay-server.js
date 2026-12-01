'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');

const WORLD_LIMIT = 150;
const MAX_PLAYERS = 4;
const ALLOWED_KILLS = new Set(['walker', 'runner', 'tank', 'spitter', 'BOSS']);

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function publicPlayer(player) {
  return {
    id: player.id, name: player.name, x: player.x, y: player.y, z: player.z,
    yaw: player.yaw, hp: player.hp, kills: player.kills,
  };
}

function broadcast(room, message, exceptId) {
  for (const player of room.values()) {
    if (player.id !== exceptId) send(player.socket, message);
  }
}

function createRelayServer(options = {}) {
  const host = options.host || '0.0.0.0';
  const port = Number(options.port ?? process.env.PORT ?? 4173);
  const staticDir = options.staticDir || __dirname;
  const maxPlayers = options.maxPlayers || MAX_PLAYERS;
  const rooms = new Map();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end('Method not allowed');
      return;
    }
    if (url.pathname === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    if (url.pathname !== '/' && url.pathname !== '/index.html') {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    fs.createReadStream(path.join(staticDir, 'index.html')).pipe(response);
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  function leave(player) {
    if (!player.room) return;
    const room = rooms.get(player.room);
    if (!room) return;
    room.delete(player.id);
    broadcast(room, { type: 'player_leave', id: player.id, name: player.name });
    if (room.size === 0) rooms.delete(player.room);
    player.room = null;
  }

  server.on('upgrade', (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const origin = request.headers.origin;
    const requestHost = request.headers.host;
    let originHost = '';
    try {
      if (origin) originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (url.pathname !== '/ws' || (origin && (!originHost || originHost !== String(requestHost).toLowerCase()))) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client, request));
  });

  wss.on('connection', socket => {
    const player = {
      id: randomUUID(), socket, room: null, name: 'Survivor',
      x: 0, y: 0, z: 0, yaw: 0, hp: 100, kills: 0, lastUpdate: 0,
    };
    const joinTimeout = setTimeout(() => {
      if (!player.room) {
        send(socket, { type: 'error', message: 'Join a squad to keep this relay connection open.' });
        socket.close(1008, 'Join required');
      }
    }, 10000);

    socket.on('message', raw => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        send(socket, { type: 'error', message: 'Invalid message.' });
        return;
      }

      if (message.type === 'join' && !player.room) {
        const roomCode = String(message.room || '').trim().toUpperCase();
        if (!/^[A-Z0-9_-]{3,12}$/.test(roomCode)) {
          send(socket, { type: 'error', message: 'Room code must be 3–12 letters or numbers.' });
          return;
        }
        let room = rooms.get(roomCode);
        if (room && room.size >= maxPlayers) {
          send(socket, { type: 'error', message: 'That squad is full.' });
          socket.close(1008, 'Squad full');
          return;
        }
        if (!room) {
          room = new Map();
          rooms.set(roomCode, room);
        }
        player.room = roomCode;
        clearTimeout(joinTimeout);
        player.name = String(message.name || 'Survivor')
          .replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 16) || 'Survivor';
        room.set(player.id, player);
        send(socket, {
          type: 'joined', id: player.id, room: roomCode,
          players: [...room.values()].filter(peer => peer.id !== player.id).map(publicPlayer),
        });
        broadcast(room, { type: 'player_join', player: publicPlayer(player) }, player.id);
        return;
      }

      const room = player.room && rooms.get(player.room);
      if (!room) {
        send(socket, { type: 'error', message: 'Join a squad before sending game updates.' });
        return;
      }

      if (message.type === 'player') {
        const now = Date.now();
        if (now - player.lastUpdate < 35) return;
        const values = ['x', 'y', 'z', 'yaw', 'hp', 'kills'].map(key => Number(message[key]));
        if (!values.every(Number.isFinite)) return;
        player.lastUpdate = now;
        player.x = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, values[0]));
        player.y = Math.max(0, Math.min(5, values[1]));
        player.z = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, values[2]));
        player.yaw = Math.max(-Math.PI * 100, Math.min(Math.PI * 100, values[3]));
        player.hp = Math.max(0, Math.min(10000, values[4]));
        player.kills = Math.max(0, Math.min(1000000, Math.floor(values[5])));
        broadcast(room, { type: 'player', player: publicPlayer(player) }, player.id);
        return;
      }

      if (message.type === 'kill') {
        if (!ALLOWED_KILLS.has(message.target) || typeof message.headshot !== 'boolean') return;
        const kills = Number(message.kills);
        if (Number.isFinite(kills)) player.kills = Math.max(player.kills, Math.min(1000000, Math.floor(kills)));
        broadcast(room, {
          type: 'kill', id: player.id, target: message.target,
          headshot: message.headshot, kills: player.kills,
        }, player.id);
      }
    });

    socket.on('close', () => {
      clearTimeout(joinTimeout);
      leave(player);
    });
    socket.on('error', error => console.error('Relay socket error:', error.message));
  });

  return {
    server,
    wss,
    rooms,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve(server.address());
      });
    }),
    close: () => new Promise((resolve, reject) => {
      for (const client of wss.clients) client.close(1001, 'Server shutting down');
      wss.close(error => {
        if (error) return reject(error);
        if (!server.listening) return resolve();
        server.close(error => error ? reject(error) : resolve());
      });
    }),
  };
}

if (require.main === module) {
  const relay = createRelayServer();
  relay.listen().then(address => {
    const displayHost = address.address === '0.0.0.0' ? 'localhost' : address.address;
    console.log(`Zombie Rush relay running at http://${displayHost}:${address.port}`);
  }).catch(error => {
    console.error('Could not start relay server:', error);
    process.exitCode = 1;
  });
}

module.exports = { createRelayServer };
