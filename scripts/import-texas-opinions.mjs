import { createReadStream } from 'node:fs'
import { createGunzip } from 'node:zlib'
import { createClient } from '@supabase/supabase-js'
import { normalizeTexasOpinion } from '../lib/paralegal/texasOpinionImport.js'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const paths = args.filter(arg => arg !== '--dry-run')
if (!paths.length) throw new Error('Usage: node scripts/import-texas-opinions.mjs [--dry-run] <court.jsonl.gz> [...]')
const {SUPABASE_URL:url, SUPABASE_SERVICE_ROLE_KEY:key} = process.env
if (!dryRun && (!url || !key)) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell.')

const db = dryRun ? null : createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
const counts = {accepted:0, excluded:0}
const batch = new Map()
let bytes = 0
async function flush() {
  if (!batch.size) return
  if (db) {
    const {error} = await db.from('mio_texas_opinions').upsert([...batch.values()], {onConflict:'id'})
    if (error) throw new Error(`Import failed after ${counts.accepted-batch.size} accepted rows: ${error.message}`)
  }
  batch.clear()
  bytes = 0
}
async function* lines(stream) {
  let carry = ''
  stream.setEncoding('utf8')
  for await (const chunk of stream) {
    const parts = (carry + chunk).split('\n')
    carry = parts.pop()
    yield* parts
  }
  if (carry) yield carry
}
for (const path of paths) {
  const input = createReadStream(path)
  const unzip = createGunzip()
  input.on('error',error=>unzip.destroy(error))
  const rows = lines(input.pipe(unzip))
  let lineNumber = 0
  for await (const line of rows) {
    lineNumber++
    if (!line.trim()) continue
    let record
    try { record = JSON.parse(line) } catch { throw new Error(`Invalid JSON in ${path} at line ${lineNumber}`) }
    const row = normalizeTexasOpinion(record)
    if (!row) { counts.excluded++; continue }
    counts.accepted++
    batch.set(row.id,row)
    bytes += Buffer.byteLength(row.body)
    if (batch.size >= 100 || bytes >= 1_000_000) await flush()
  }
  await flush()
  console.log(path, counts)
}
