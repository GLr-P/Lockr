// Fills the cache with games to compare against.
// node scripts/coach/collect.mjs mine <account> <n>        the account's newest ranked games
// node scripts/coach/collect.mjs peers <hero id> <n>       ranked Oracle+ games on a hero (half won, half lost)
import { facts } from './game.mjs'
import { peers, addPeers, rankedGames } from './lists.mjs'
const [mode, a, n = 10] = process.argv.slice(2)
let ids
if (mode === 'mine') ids = (await rankedGames(+a)).slice(0, +n).map((g) => g.match_id)
else { if ((peers()[a] ?? []).length < +n) await addPeers(+a, +n); ids = peers()[a].map((x) => x.id) }
let ok = 0
const todo = [...ids], work = async () => { while (todo.length) { const id = todo.shift(); try { await facts(id); ok++ } catch (e) { console.log(id, String(e.message).slice(0, 160)) } } }
await Promise.all([work(), work(), work()])
console.log(mode, a, `${ok}/${ids.length} games ready`)
