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
  assert.deepEqual(await (await fetch(`${baseUrl}/healthz`)).json(), { ok: true, rooms: 0, publicRooms: 0 });

  const first = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  const second = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  const browser = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  const quickJoiner = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  clients.push(first, second, browser, quickJoiner);
  await Promise.all([first, second, browser, quickJoiner].map(socket => new Promise(resolve => socket.once('open', resolve))));

  const firstJoined = nextMessage(first, 'joined');
  first.send(JSON.stringify({ type: 'join', room: 'TEAM7', name: 'Ranger <script>' }));
  const firstRoom = await firstJoined;
  assert.equal(firstRoom.room, 'TEAM7');

  const invalidMessage = nextMessage(first, 'error');
  first.send('null');
  assert.match((await invalidMessage).message, /JSON object/);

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

  const browserRooms = nextMessage(browser, 'room_list');
  browser.send(JSON.stringify({ type: 'browse' }));
  assert.deepEqual((await browserRooms).rooms, []);

  const publicJoin = nextMessage(quickJoiner, 'joined');
  const browserSeesGlobalRoom = nextMessage(browser, 'room_list');
  quickJoiner.send(JSON.stringify({ type: 'quick_join', name: 'Global Runner' }));
  const globalRoom = await publicJoin;
  assert.equal(globalRoom.public, true);
  assert.equal(globalRoom.players.length, 0);

  const globalRooms = await browserSeesGlobalRoom;
  assert.equal(globalRooms.rooms.length, 1);
  assert.equal(globalRooms.rooms[0].code, globalRoom.room);
  assert.equal(globalRooms.rooms[0].players, 1);

  const quickJoinSeesAnotherPlayer = nextMessage(quickJoiner, 'player_join');
  const browserJoin = nextMessage(browser, 'joined');
  browser.send(JSON.stringify({ type: 'join', room: globalRoom.room, name: 'Browser Player' }));
  await browserJoin;
  assert.equal((await quickJoinSeesAnotherPlayer).player.name, 'Browser Player');
});

test('rejects a foreign websocket origin unless it is explicitly allowed', async t => {
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, allowedOrigins: ['https://game.example'] });
  const address = await relay.listen();
  t.after(() => relay.close());
  const connect = origin => new Promise(resolve => {
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/ws`, { origin });
    client.once('open', () => { client.close(); resolve(true); });
    client.once('unexpected-response', () => resolve(false));
    client.once('error', () => resolve(false));
  });
  assert.equal(await connect('https://evil.example'), false);
  assert.equal(await connect('https://game.example'), true);
});
