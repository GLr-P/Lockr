# Lockr (code)

Deadlock build research web app. Hub docs: `../ABOUTME.md`, `../Information/PLAN.md` (phases), `../Research/data-sources.md`
(every API endpoint we use, limits, how matches get ingested).

## Commands

- `npm run dev`: dev server at http://localhost:5173/Lockr/ (hub `.claude/launch.json` name `lockr`)
- `npm run build`: typecheck (tsgo) + build to `dist/`
- Push to `main` deploys to https://glr-p.github.io/Lockr/ (`.github/workflows/pages.yml`)
- Windows app: `npm run app` (build + run), `npm run dist` (installer in `release/`). Release = bump `version` in package.json, push tag `vX.Y.Z`: `.github/workflows/release.yml` builds and attaches the installer.
- App test run (off-screen, no real upload, own data folder): env `LOCKR_DRY_RUN=1 LOCKR_CACHE_DIR=<fake cache> LOCKR_SHOT=<png> LOCKR_SHOT_HASH=#tab=upload`, arg `--user-data-dir=<tmp>`; unset `ELECTRON_RUN_AS_NODE`. capturePage sometimes fails once (UnknownVizError): rerun.

## Architecture

- Static Vite + React + TS. No server; the browser calls https://api.deadlock-api.com (CORS open, no key).
- `src/api.ts`: the only place that fetches. Dedupes, caches 1 h (memory + sessionStorage), max 4 in flight, retries 429/503 with Retry-After.
- `src/data.ts`: heroes/items/ranks assets, `Filters` → API params (`filterParams`; timestamps rounded to the UTC day so the API cache hits).
- `src/stats.ts`: Wilson interval, item rows (pick rate, win rate, delta, "sure delta" = low end of 95% range − base).
- `src/BuildExplorer.tsx`: item table; clicking items adds them to `include_item_ids` (next-item explorer).
- `src/queries.ts` (build queries), `src/players.ts` + `src/TopPlayers.tsx` (top players: candidate pools, score, player detail).
- `src/salts.ts` + `src/Upload.tsx`: Upload tab (Steam httpcache replay links → POST /v1/matches/salts, batches of 1000). `getSaved` in api.ts keeps leaderboards in localStorage (fresh 1 h, fallback 7 days).
- `src/me.ts` + `src/MeFriends.tsx`: saved players (localStorage `lockr:players`, `lockr:me`), match history (match_mode 1 unranked, 4 ranked; win = match_result === player_team), enemies, mates.
- Known pros/streamers: `src/known.ts` merges `src/scene.json` (generated: `node scripts/known-players.mjs`, Liquipedia player pages + tournament rosters, about 4 min, rerun now and then; lazy-loaded), `src/known-extra.json` (hand-checked, e.g. streamers not on Liquipedia: add only with evidence such as many pro Steam friends) and user labels (localStorage).
- Build helper (main tab, URL `en=` enemies): `src/BuildHelper.tsx` is one long page of sections (design, suggested, counters, power spikes, all items, builds to import, abilities) + `src/helper/` (shared scoring `rate()`, Designer with investment tiers, Spikes, AllItems). `src/helperData.ts` holds every query: data source (ranks/pros/top 25/me via account_ids), published builds (hero-build-stats + /v1/builds). Items are scored vs buys at the same souls (see engine below). `src/DataPicker.tsx`: rank presets + people chips.
- Build editor (v0.9.0): `src/helper/BuildEditor.tsx` (in-game style categories, optional, notes, drag and drop, helper column, shop, ability order), `build.ts` (model, suggestBuild, migration), `gameCode.ts` (in-game Copy/Paste Build code: base64 + zstd + protobuf; fzstd decodes). Share links `#code=`.
- Build helper engine (v0.8.0, `src/helper/engine.ts`): soul clock from `/v1/analytics/player-performance-curve` (hero, Oracle+ `REF_TIER`) sets phases 0-12/12-20/20-26/26+ and budgets; Score inputs from item-stats `bucket=net_worth_by_1000` (each buy vs every buy at the same souls); playstyles from a 1,000-game sample (`/v1/matches/metadata`, `getReduced` in api.ts) classified by soul share (gun/spirit/hybrid/melee/support), style numbers blended toward all games (K=120). `sheet.ts`: `autoBuild` (budget fill, spikes from owned items, earliest wins), `nextPaths`, `situationalByPhase`. item-flow-stats now only feeds the baseline cards and the item panel.
- Patches: `assets.patches` from /v2/patches; `heroChanges` finds each hero's last change; time window 'hero' (default) starts at that change (`heroSince`, at least 3 days back). `src/Patches.tsx` tab, `src/Sidebar.tsx` nav.
- `src/PlayerCompare.tsx`: top player typical build path + import to helper, you-vs-them cards, profile rank ladder (per 30 min, hero-stats `bucket=avg_badge` + game-stats durations). `src/HeroPanel.tsx`: tier list hero details. `Scope.accounts` (queries.ts) = pros on Item stats.
- `src/Analysis.tsx` (Analysis tab, URL `a=`): player per-game stats (`/v1/players/hero-stats`) vs `/v1/analytics/hero-stats` at their rank (same definitions, checked), strengths/weaknesses, item advice, weekly trend.
- `src/Coaching.tsx` + `src/coach.ts` (Coaching tab, player = URL `a=`): last 30/60/100 games from bulk `/v1/matches/metadata` (account_ids + only_filtered_players + stats/items/deaths, ~30 KB a game) vs `player-performance-curve` per hero at the shared rank picker (Oracle+ default, 30 days). Snapshots at 3,6,9,12,15,20,25... min; span rates (per minute in each span), totals, findings, item timings vs item-stats avg_buy_time_s. One match: `/v1/matches/{id}/metadata` reduced (lane enemies, deaths with killer, damage matrix, objectives). Bulk start_time is a "YYYY-MM-DD hh:mm:ss" UTC string. Soul sources (v0.15.0): bulk has named `gold_source_<name>_gold(_orbs)`, single match a `gold_sources` array numbered 1 players, 2 lane creeps, 3 neutrals, 4 bosses, 5 treasure, 6 assists, 7 denies, 8 team bonus, 9-11 ability/items, 12 breakable, 13 goose egg (checked against the curve).
- `src/RankTimeline.tsx` (v0.16.0, under the rank ladder in Me & friends and Analysis): Coaching numbers per part of the game (lane 0-9, early 9-15, mid 15-25, late 25-35) vs every rank and pros on the player's heroes (last 60 games, heroes with 2+). `curvesByTier` = player-performance-curve `bucket=avg_badge` (one request per hero, badges summed into tiers by samples); pros via account_ids. "Plays like" per phase. Coaching highlights: `highlights()` picks the 3 heaviest bad/good findings, one per `topic`. Death review (v0.17.0): `match_paths` (1 s, x/y scaled 0-16383 to x_min..x_max, health 0 = dead, index = game second) gives who was alive within 2000 units 2 s before each death (alone / outnumbered = 2+ extra enemies / even); killer souls gap from snapshots. Team lead uses fixed times only. v0.18.0: Report card view (`AREAS`, `areaScore`, `grade`: A ≥+15%, B ≥+5%, C ±5%, D ≥−15%, F; this week vs last, or last 10 vs 10 before when under 4 games this week) and `likeThisGame` (one match vs your average win/loss on the hero). v0.19.0: start point (`getMark`/`saveMark`, localStorage `lockr:coach-mark` per account): report card since vs before, `GameTrend` chart of `gameScore` per game. Unspent souls was tried and dropped: `net_worth_at_buy` minus held item costs goes negative in ~70% of buys.
- `src/Weights.tsx`: weight sliders saved in localStorage (`lockr:top-weights`, `lockr:helper-weights`). Top players returns score parts (`SCORE_WEIGHTS`, `scoreWith` in players.ts) so weights re-sort without refetching.
- Windows app (`desktop/`): `main.ts` serves `out/renderer` on `lockr://app/`, tray, close-to-tray, start with Windows (`--hidden`), update notice from GitHub releases. `uploader.ts` reads the Steam httpcache (path from registry) on folder change + every 10 min, sends only unseen salts (state in userData `uploader.json`). `preload.ts` exposes `window.lockrDesktop` (types in `src/desktopBridge.ts`); the Upload tab shows its controls. `src/saltParse.ts` is shared by site and app (no imports).
- Hero + chosen items live in the URL hash so builds can be shared. Filters persist in localStorage.

## Rules

- Keep API calls cheap: narrow filters, never loop many uncached analytics queries.
- Always show sample sizes; fade low-sample rows.
- Any comparison with other players uses the shared rank picker (`DataPicker`, Oracle+ default). Never give a page its own rank default (owner corrected this twice: v0.9.8, v0.14.1).
- Generic wording; friends' Steam IDs only in the user's own browser storage.
