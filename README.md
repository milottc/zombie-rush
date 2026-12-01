# Zombie Rush

## Global relay and squads

The relay provides a public room browser, quick join, private room codes, room presence, player avatars, and a shared squad kill feed/scoreboard. Everyone must connect to the **same reachable relay URL** to see the same rooms. Public room listings cover that relay instance; room state is in memory and clears when the process restarts. The relay supports rooms of up to four.

The relay shares player positions and stats, not zombie simulation: each browser currently runs its own horde and wave progression. No player accounts are required.

### Run a relay

1. Install Node.js 18 or newer.
2. Run `npm install` and `npm start`.
3. Open `http://localhost:4173` for local testing.
4. For internet play, deploy the relay on a public host behind HTTPS/WSS, allowing WebSocket upgrades at `/ws`. Share that public relay address with friends.

If the game page is hosted on another origin, set `ALLOWED_ORIGINS` to its exact origin(s), comma-separated, before starting the relay. For a TLS reverse proxy, forward `X-Forwarded-Proto` so the relay can verify same-origin browser connections. Example:

```sh
ALLOWED_ORIGINS=https://your-game.example npm start
```

In the game menu, enter the relay base URL or WebSocket endpoint (for example `https://relay.example` or `wss://relay.example/ws`). The client upgrades HTTPS to WSS automatically and remembers the URL. Invite links also include the relay URL so friends join the same global room directory. All users must use the same relay host; this implementation is a single relay process, not a multi-region or Redis-backed cluster.

Run `npm test` to verify room discovery, public quick join, presence relaying, and origin restrictions.
