'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const WebSocket = require('ws');
const { createRelayServer } = require('../relay-server');

function nextMessage(socket, type) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), 2000);
    const onMessage = data => {
      const message = JSON.parse(data.toString());
      if (message.type !== type) return;
      clearTimeout(timeout);
      socket.off('message', onMessage);
      resolve(message);
    };
    socket.on('message', onMessage);
  });
}

test('serves the game and relays room presence, positions, and kills', async t => {
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, staticDir: path.join(__dirname, '..') });
  const address = await relay.listen();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const clients = [];
  t.after(async () => {
    clients.forEach(client => client.close());
    await relay.close();
  });

  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /ZOMBIE ATTACK/);
  assert.deepEqual(await (await fetch(`${baseUrl}/healthz`)).json(), { ok: true, rooms: 0 });

  const first = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  const second = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  clients.push(first, second);
  await Promise.all([new Promise(resolve => first.once('open', resolve)), new Promise(resolve => second.once('open', resolve))]);

  const firstJoined = nextMessage(first, 'joined');
  first.send(JSON.stringify({ type: 'join', room: 'TEAM7', name: 'Ranger <script>' }));
  const firstRoom = await firstJoined;
  assert.equal(firstRoom.room, 'TEAM7');

  const firstSeesJoin = nextMessage(first, 'player_join');
  const secondJoined = nextMessage(second, 'joined');
  second.send(JSON.stringify({ type: 'join', room: 'TEAM7', name: 'Scout' }));
  const secondRoom = await secondJoined;
  assert.equal(secondRoom.players.length, 1);
  assert.equal(secondRoom.players[0].name, 'Ranger script');
  await firstSeesJoin;

  const receivedPosition = nextMessage(second, 'player');
  first.send(JSON.stringify({ type: 'player', x: 999, y: 0, z: -6, yaw: 1, hp: 75, kills: 3 }));
  const playerUpdate = await receivedPosition;
  assert.equal(playerUpdate.player.x, 150);
  assert.equal(playerUpdate.player.z, -6);
  assert.equal(playerUpdate.player.kills, 3);

  const receivedKill = nextMessage(second, 'kill');
  first.send(JSON.stringify({ type: 'kill', target: 'BOSS', headshot: true, kills: 4 }));
  const killUpdate = await receivedKill;
  assert.equal(killUpdate.target, 'BOSS');
  assert.equal(killUpdate.kills, 4);
});
