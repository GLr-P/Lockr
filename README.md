# Lockr

Deadlock build research: which items a hero buys, how each one changes the win rate (with confidence ranges so luck
is obvious), item combos, a build helper tuned to the enemy team, the top players on each hero (with adjustable
score weights), your own and your friends' stats, and an analysis of how you compare with players at your rank.

**Use it:** https://glr-p.github.io/Lockr/ or get **Lockr for Windows** from [Releases](https://github.com/GLr-P/Lockr/releases/latest):
the same site as an app, plus a built-in uploader that sits in the tray and sends the Deadlock matches Steam saves
(only match ids and their download keys, read from Steam's download cache).

Data comes from the community [Deadlock API](https://deadlock-api.com) (not Valve). Matches only count once someone has
uploaded them.

Built with Vite, React, TypeScript and Electron. `npm install`, then `npm run dev` (website) or `npm run app` (Windows app);
`npm run dist` builds the installer. Pushing a `v*` tag builds and attaches the installer to a GitHub release.
