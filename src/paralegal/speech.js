// Speech synthesis is shared by the whole document. Only the active Mio
// control may cancel its playback or open a microphone.
let owner
export function claimAudio(stop) {
  if (owner !== stop) owner?.()
  owner = stop
  return () => { if (owner === stop) owner = null }
}

export function localVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || []
  const english = voices.filter(v => v.localService === true && /^en([-_]|$)/i.test(v.lang))
  return english.find(v => v.default) || english.find(v => v.lang === 'en-US') || english[0]
}

// Supply the selected local voice explicitly. Never let an empty voice list
// implicitly select a remote service. Short utterances avoid mobile cutoffs.
export function speakReply(text, done) {
  const synth = window.speechSynthesis
  const voice = localVoice()
  if (!voice || !window.SpeechSynthesisUtterance) throw new Error('No local English voice available. Use text or install a device voice.')
  let rest = String(text || '').trim()
  let current, timeout
  if (rest.length > 2000) rest = rest.slice(0, 1950).replace(/\s+\S*$/, '') + '. Read the rest on screen.'

  function cancel() {
    clearTimeout(timeout)
    if (!current) return
    current.onend = current.onerror = null
    current = null
    synth.cancel()
  }

  function next() {
    if (!rest) { done(); return }
    const boundary = rest.slice(0, 190).search(/[.!?]\s/)
    const space = rest.lastIndexOf(' ', 190)
    const end = boundary >= 0 ? boundary + 1 : rest.length > 190 && space > 0 ? space : 190
    const item = new window.SpeechSynthesisUtterance(rest.slice(0, end))
    current = item
    rest = rest.slice(end).trim()
    item.lang = voice.lang
    item.voice = voice
    item.onend = () => {
      if (current !== item) return
      clearTimeout(timeout)
      current = null
      next()
    }
    item.onerror = () => {
      if (current !== item) return
      cancel()
      done('Playback stopped. Check your audio settings and try again.')
    }
    timeout = setTimeout(item.onerror, 45000)
    try { synth.speak(item) } catch { item.onerror() }
  }
  next()
  return cancel
}
