# Coaching from replays

Node scripts, not part of the site. Cache: `node_modules/.cache/coach` (about 0.7 MB a game).

- `review.mjs <account> [--games 12] [--match id] [--focus file] [--seen file]`: new ranked games, patterns vs Oracle+, focus tracking.
- `zoom.mjs <account> <match> <from s> <to s> [step]`: one stretch second by second.
- `collect.mjs mine <account> <n>` / `collect.mjs peers <hero id> <n>`: fills the cache. Rerun after timeouts, finished games are skipped.
- `win-model.mjs`: prices deaths, kills and objectives in win chance.
- `game.mjs`: the numbers per player. Bump `VERSION` when a definition changes; games are recomputed without a new download.

## Replay queries (`demo.mjs`)

- `POST /v1/matches/demo/query` runs SQL on the 250 MB replay on the API's side; about 1 MB comes back. 25 s a game when quiet, over 4 minutes when busy. 2,500 units an hour, 8 jobs at once; a stopped script's jobs keep their slots.
- Table names unquoted, `m_` columns quoted. Position: (cell - 64) * 512 + vec. Match clock = (tick - paused ticks) / 64.
- Rows are missing while an entity doesn't change (dead players): carry values forward. Max health comes from the controller, not the pawn.
- Stamina, bullet and melee hit events are empty. **Purchase events miss items:** buys come from the match file.
- Some games have no replay.
