// Bundles the match coach for the Discord bot (Loungr).   node scripts/bot-coach.mjs [out file]
// Run again after changing src/coach.ts, then deploy Loungr.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] ?? path.join(root, '../../Loungr/Code/server/vendor/lockr-coach.mjs')
const botApi = path.join(root, 'src/bot/api.ts')
const b = await rolldown({
  input: path.join(root, 'src/bot/coach.ts'),
  platform: 'node',
  plugins: [{ name: 'bot-api', resolveId: (id, from) => (/(^|\/)\.{1,2}\/api$/.test(id) && from !== botApi ? botApi : null) }],
})
await b.write({ file: out, format: 'esm', codeSplitting: false, banner: '// Generated from Lockr (scripts/bot-coach.mjs). Do not edit here.' })
const src = fs.readFileSync(path.join(root, 'src/bot/coach.ts'), 'utf8').replace(/\r\n/g, '\n')
const types = src.slice(src.indexOf('export interface Line'), src.indexOf('const clock'))
fs.writeFileSync(out.replace(/\.mjs$/, '.d.mts'), `// Generated from Lockr (scripts/bot-coach.mjs). Do not edit here.\n${types}export function reviewMatch(matchId: number, accountId: number): Promise<Review | null>\n`)
console.log('wrote', out)
