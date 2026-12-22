import { claimAudio, speakReply } from './speech.js'

const initial = { phase: 'idle', replies: false, continuous: false, network: false, notice: '' }

// One turn at a time. Invalidate callbacks before abort/cancel, since the
// browser may still deliver a result, end or error after cancellation.
export function createVoiceSession(render, ask) {
  let state = initial
  let generation = 0
  let mic, cancelSpeech, timer, release
  function update(changes) {
    state = { ...state, ...changes }
    render(state)
  }
  function clear() {
    generation++
    clearTimeout(timer)
    const old = mic
    mic = null
    try { old?.abort() } catch { /* already closed */ }
    cancelSpeech?.()
    cancelSpeech = null
    release?.()
    release = null
  }
  function stop(notice = '') {
    clear()
    update({ ...initial, notice })
  }
  function claim() {
    release = claimAudio(stop)
  }
  function active(id) {
    return generation === id && !document.hidden
  }
  function idle(notice = '') {
    clear()
    update({ phase: 'idle', notice })
  }
  function listen() {
    clear()
    if (document.hidden) return stop()
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) return stop('Voice input is unavailable here. Type your question.')
    claim()
    const id = generation
    try {
      const rec = new Recognition()
      if (!state.network && !('processLocally' in rec)) {
        return stop('On-device recognition is unavailable. Type or allow browser transcription for this session.')
      }
      if ('processLocally' in rec) rec.processLocally = !state.network
      if (!state.network && rec.processLocally !== true) return stop('On-device recognition is unavailable.')
      rec.lang = 'en-US'
      rec.continuous = false
      rec.interimResults = false
      rec.maxAlternatives = 1
      let question = ''
      rec.onresult = event => {
        if (!active(id) || question) return
        question = Array.from(event.results || []).filter(r => r.isFinal !== false)
          .map(r => r[0]?.transcript || '').join(' ').trim()
        if (question) {
          try { rec.stop() } catch { /* already ending */ }
        }
      }
      rec.onerror = event => {
        if (!active(id)) return
        const reason = {
          'not-allowed': 'Microphone permission denied.',
          'service-not-allowed': 'Speech recognition is blocked.',
          'audio-capture': 'Check your microphone or headset.',
          'no-speech': 'No speech detected.',
          'language-not-supported': 'Install English on-device recognition or explicitly allow browser transcription.',
        }[event.error]
        stop(reason || 'Voice input failed. Type or try again.')
      }
      rec.onend = () => {
        if (!active(id)) return
        mic = null
        if (!question) return stop('No speech detected.')
        if (/^(stop|stop listening|end conversation|cancel)[.!?]?$/i.test(question)) return stop()
        // Wait for the microphone to close before submitting, even on fast answers.
        idle()
        ask(question)
      }
      mic = rec
      update({ phase: 'listening', notice: '' })
      timer = setTimeout(() => stop('Microphone timed out.'), 30000)
      rec.start()
    } catch {
      stop('Could not start the microphone. Check permissions or type your question.')
    }
  }
  function play(text, followUp = false) {
    clear()
    if (document.hidden || !text?.trim()) return stop()
    claim()
    const id = generation
    update({ phase: 'speaking', notice: '' })
    try {
      cancelSpeech = speakReply(text, error => {
        if (!active(id)) return
        if (error) return stop(error)
        if (!followUp || !state.continuous) return idle()
        update({ phase: 'waiting' })
        // Leave time for speaker/headset output to drain before reopening the mic.
        timer = setTimeout(() => { if (active(id)) listen() }, 550)
      })
    } catch (e) {
      stop(e.message)
    }
  }
  function beginTurn(fromMic) {
    clear()
    const id = generation
    if (state.replies || fromMic) claim()
    update({ phase: 'working', notice: '' })
    if (state.replies) timer = setTimeout(() => stop('Delayed response. Check the answer on screen.'), 60000)
    return result => {
      if (!active(id)) return
      if (!result) return stop()
      if (!state.replies) return idle()
      if (result.reviewRequired || result.incomplete) {
        update({ continuous: false })
        return play('Please review the response on screen.')
      }
      play(result.text, fromMic)
    }
  }
  function watch() {
    // Some browsers populate the local voice list only after the first query.
    try { window.speechSynthesis?.getVoices?.() } catch { /* handled at playback */ }
    const hide = () => { if (document.hidden) stop() }
    const leave = () => stop()
    const changed = () => {
      if (state.phase !== 'idle' || state.replies || state.network) {
        stop('Audio devices changed. Check your output before restarting voice.')
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leave)
    window.navigator.mediaDevices?.addEventListener?.('devicechange', changed)
    return () => {
      clear()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leave)
      window.navigator.mediaDevices?.removeEventListener?.('devicechange', changed)
    }
  }
  return {
    get state() { return state },
    listen, stop, beginTurn, watch, dispose: clear,
    read: text => play(text),
    test: () => play('Mio audio check. Make sure only you can hear this.'),
    replies: enabled => enabled ? update({ replies: true, notice: '' }) : stop(),
    network: enabled => update({ network: enabled, notice: '' }),
    continuous: enabled => {
      if (!enabled && state.phase === 'waiting') idle()
      update({ continuous: enabled && state.replies })
    },
  }
}
