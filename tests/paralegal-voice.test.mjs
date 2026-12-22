import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createVoiceSession } from '../src/paralegal/voiceSession.js'

let voice, spoken, questions, microphones, cancellations
class FakeMic {
  processLocally = false
  start() { microphones.push(this) }
  stop() { this.stopped = true }
  abort() { this.aborted = true }
  result(transcript, isFinal = true) {
    this.onresult({ results: [Object.assign([{ transcript }], { isFinal })] })
  }
}

beforeEach(t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  spoken = []
  microphones = []
  questions = []
  cancellations = 0
  globalThis.document = { hidden: false }
  globalThis.window = {
    SpeechRecognition: FakeMic,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text } },
    speechSynthesis: {
      getVoices: () => [{ lang: 'en-US', localService: false, default: true }, { lang: 'en-US', localService: true }],
      speak: item => spoken.push(item),
      cancel: () => { cancellations++ },
    },
  }
  voice = createVoiceSession(() => {}, text => questions.push(text))
})
afterEach(() => {
  voice.dispose()
  delete globalThis.window
  delete globalThis.document
})
function continuous() {
  voice.replies(true)
  voice.continuous(true)
}

test('silent on launch, no automatic mic on a typed turn, only the final response is spoken', t => {
  voice.beginTurn(false)({ text: 'Silent' })
  assert.equal(spoken.length, 0)
  continuous()
  voice.beginTurn(false)({ text: 'Synthetic answer', steps: [{ text: 'Hidden tool' }] })
  assert.deepEqual(spoken.map(s => s.text), ['Synthetic answer'])
  assert.equal(spoken[0].voice.localService, true)
  spoken[0].onend()
  t.mock.timers.tick(1000)
  assert.equal(microphones.length, 0)
})

test('accept one final transcript after mic closes, then wait for last playback chunk and cooldown', t => {
  continuous()
  voice.listen()
  const [mic] = microphones
  assert.equal(mic.processLocally, true)
  mic.result('Partial', false)
  mic.result('Synthetic calendar')
  mic.result('Duplicate')
  assert.ok(mic.stopped)
  assert.deepEqual(questions, [])
  mic.onend()
  mic.onend()
  assert.deepEqual(questions, ['Synthetic calendar'])
  voice.beginTurn(true)({ text: 'First sentence. Second sentence.' })
  spoken[0].onend()
  t.mock.timers.tick(1000)
  assert.equal(microphones.length, 1)
  spoken[1].onend()
  t.mock.timers.tick(549)
  assert.equal(microphones.length, 1)
  t.mock.timers.tick(1)
  assert.equal(microphones.length, 2)
  microphones[1].result('Stop.')
  microphones[1].onend()
  assert.equal(voice.state.replies, false)
  assert.equal(questions.length, 1)
})

test('interrupt cancels playback, Stop discards late speech, recognition and agent callbacks', t => {
  continuous()
  voice.beginTurn(true)({ text: 'First' })
  const late = spoken[0].onend
  voice.listen()
  assert.equal(cancellations, 1)
  late()
  const [mic] = microphones
  voice.stop()
  assert.ok(mic.aborted)
  mic.result('Ignored')
  mic.onend()
  assert.deepEqual(questions, [])
  continuous()
  const finish = voice.beginTurn(true)
  voice.stop()
  finish({ text: 'Late' })
  t.mock.timers.tick(30000)
  assert.equal(microphones.length, 1)
  assert.equal(spoken.length, 1)
})

test('no silent remote fallback for input or output, opt-in expires with Stop', () => {
  delete window.SpeechRecognition
  window.webkitSpeechRecognition = class extends FakeMic { constructor() { super(); delete this.processLocally } }
  voice.listen()
  assert.equal(microphones.length, 0)
  assert.match(voice.state.notice, /On-device/)
  voice.network(true)
  voice.listen()
  assert.equal(microphones.length, 1)
  voice.stop()
  assert.ok(!voice.state.network)
  window.speechSynthesis.getVoices = () => [{ lang: 'en-US', localService: false }]
  voice.test()
  assert.equal(spoken.length, 0)
  assert.match(voice.state.notice, /local English/)
})

test('permission denial, silent timeouts, missing support, and playback failures do not retry', t => {
  continuous()
  voice.listen()
  microphones[0].onerror({ error: 'not-allowed' })
  microphones[0].onend()
  assert.match(voice.state.notice, /permission/)
  voice.listen()
  t.mock.timers.tick(30000)
  assert.ok(microphones[1].aborted)
  delete window.SpeechRecognition
  voice.listen()
  assert.match(voice.state.notice, /unavailable/)
  continuous()
  voice.beginTurn(true)({ text: 'Hello' })
  spoken[0].onerror()
  t.mock.timers.tick(60000)
  assert.equal(microphones.length, 2)
  assert.equal(voice.state.phase, 'idle')
  assert.equal(voice.state.continuous, false)
})

test('review results stay on screen and end continuous mode', t => {
  continuous()
  voice.beginTurn(true)({ reviewRequired: true, text: 'Synthetic draft body' })
  assert.deepEqual(spoken.map(s => s.text), ['Please review the response on screen.'])
  spoken[0].onend()
  t.mock.timers.tick(1000)
  assert.equal(microphones.length, 0)
  assert.equal(voice.state.continuous, false)
})

test('switching panels cancels the old owner and prevents loopback', () => {
  const dashboard = createVoiceSession(() => {}, () => {})
  continuous()
  voice.listen()
  dashboard.read('Synthetic reply')
  assert.ok(microphones[0].aborted)
  assert.equal(voice.state.continuous, false)
  voice.listen()
  assert.equal(cancellations, 1)
  dashboard.dispose()
  assert.equal(microphones[1].aborted, undefined)
})

test('disabling continuous during the delay prevents restart and hiding suppresses late speech', t => {
  continuous()
  voice.beginTurn(true)({ text: 'Test' })
  spoken[0].onend()
  voice.continuous(false)
  t.mock.timers.tick(600)
  assert.equal(microphones.length, 0)
  const finish = voice.beginTurn(true)
  document.hidden = true
  finish({ text: 'Ignored' })
  assert.equal(spoken.length, 1)
})

test('device changes, page hiding and cleanup disarm playback and pending microphone restarts', t => {
  globalThis.document = Object.assign(new EventTarget(), { hidden: false })
  const devices = new EventTarget()
  globalThis.window = Object.assign(new EventTarget(), window, { navigator: { mediaDevices: devices } })
  const unwatch = voice.watch()
  continuous()
  voice.beginTurn(true)({ text: 'Check output' })
  devices.dispatchEvent(new Event('devicechange'))
  assert.equal(cancellations, 1)
  assert.ok(!voice.state.replies)
  continuous()
  voice.listen()
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.ok(microphones[0].aborted)
  document.hidden = false
  continuous()
  voice.beginTurn(true)({ text: 'Do not restart' })
  spoken.at(-1).onend()
  unwatch()
  t.mock.timers.tick(1000)
  assert.equal(microphones.length, 1)
})

test('a delayed reply is text only, even if the request eventually succeeds', t => {
  continuous()
  const finish = voice.beginTurn(true)
  t.mock.timers.tick(60001)
  finish({ text: 'Late' })
  assert.equal(spoken.length, 0)
  assert.equal(voice.state.replies, false)
})
