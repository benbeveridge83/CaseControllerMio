import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

test('central Paralegal dashboard is wired into Mio navigation', () => {
  const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(source, /import ParalegalDashboard from '\.\/paralegal\/ParalegalDashboard\.jsx'/)
  assert.match(source, /value: 'paralegal', label: 'Paralegal'/)
  assert.match(source, /<ParalegalDashboard getSnapshot=\{needToSetParalegalSnapshot\} \/>/)
})

test('dashboard component talks to the unified agent and supports voice', () => {
  const url = new URL('../src/paralegal/ParalegalDashboard.jsx', import.meta.url)
  assert.equal(existsSync(url), true)
  const source = readFileSync(url, 'utf8')
  assert.match(source, /paralegalAgent/)
  assert.match(source, /SpeechRecognition|webkitSpeechRecognition/)
  assert.match(source, /speechSynthesis/)
  assert.match(source, /Stop/)
})

test('agent client posts to the unified agent endpoint with a normalized snapshot', () => {
  const url = new URL('../src/paralegal/agent-client.js', import.meta.url)
  assert.equal(existsSync(url), true)
  const source = readFileSync(url, 'utf8')
  assert.match(source, /\/api\/paralegal\/agent/)
  assert.match(source, /normalizeNeedToSetSnapshot/)
})
