# Go in Row: notes for agents

- Read docs/ARCHITECTURE.md (the contract and who owns what) before changing code.
- **The bot agent is in charge of the bot architecture.** The agent implementing
  the bot engine owns `server/src/bots/**`, `shared/src/ai/**`, the bot types in
  `shared/src/protocol.ts` (`BotInfo`, `PlayComputerRequest`), the bot routes and
  docs/BOTS.md, and decides how and where the engine runs. Other agents, the
  frontend included, don't redesign these: they adjust to the bot agent's design.
  UI changes the bot agent needs are listed under "Frontend follow-ups" in
  docs/BOTS.md.
- The game rules in `shared/src/engine.ts` are decided by the project owner
  (13×13, simple ko, suicide illegal unless it makes five, five or more in a row
  wins, no legal move is a draw). Change them only when the owner asks.
- Checks: `npm run typecheck`, `npm test`, `npm run build`, `npm run e2e`.
