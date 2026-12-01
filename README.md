# Zombie Rush

## Play with friends

The room relay shares player positions, names, health, and kill scores. Friends appear as avatars in your world, with a shared squad kill board and kill feed. Zombie waves are still simulated separately on each player's browser; this relay is not an authoritative shared-horde server. It does not require player accounts.

1. Install Node.js 18 or newer.
2. Run `npm install`, then `npm start`.
3. Open `http://localhost:4173`, enter a room code and player name, then connect.
4. Share the copied invite link with friends on the same hosted server.

For internet play, host this app on a server that accepts WebSocket upgrades at `/ws` and share that server's URL. Keep the game page and relay on the same origin. The relay limits rooms to four players.

Run `npm test` to verify the relay.
