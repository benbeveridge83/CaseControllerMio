import { useCallback, useState, useRef, useEffect, useLayoutEffect } from 'react'
import { paralegalAgent } from './agent-client.js'
import { createVoiceSession } from './voiceSession.js'

const STORAGE_KEY = 'mioParalegalFloatingPanelV1'
const QUICK_PROMPTS = [
  'What needs my attention first?',
  'Show me my calendar for this week.',
  'Open the Smith matter dashboard.'
]

function navLabel(action) {
  const name = action?.name || ''
  const input = action?.input || {}
  switch (name) {
    case 'app_get_context': return 'Reading current page'
    case 'app_navigate': return `Navigating to ${input.page || '…'}`
    case 'app_open_matter': return `Opening matter ${input.name || input.matterId || '…'}`
    case 'app_open_client': return `Opening client ${input.name || input.clientId || '…'}`
    case 'app_select_tab': return `Selecting tab ${input.tab || '…'}`
    case 'app_search': return `Searching ${input.scope || 'matters'}: ${input.query || '…'}`
    case 'app_apply_filters': return 'Applying filters'
    case 'app_open_new_tab': return `Opening ${input.page || '…'} in a new tab`
    default: return name
  }
}

export default function ParalegalFloatingPanel({ getSnapshot }) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') } catch { return null }
  })
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [navSteps, setNavSteps] = useState([])
  const scrollRef = useRef(null)
  const request = useRef(null)
  const submitRef = useRef(null)
  const [audio, setAudio] = useState(null)
  const [voice] = useState(() => createVoiceSession(setAudio, text => submitRef.current(text, true)))
  const { replies, continuous, network, phase, notice } = audio || voice.state
  const listening = phase === 'listening'
  const speaking = phase === 'speaking'
  const active = listening || speaking || phase === 'waiting'
  const hasMic = typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition)
  const hasSpeech = typeof window !== 'undefined' && !!(window.speechSynthesis && window.SpeechSynthesisUtterance)

  const stop = useCallback(() => {
    voice.stop()
    request.current?.abort()
    request.current = null
    setBusy(false)
  }, [voice])

  useLayoutEffect(() => { submitRef.current = submit })
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!open) return
    const unwatch = voice.watch()
    const escape = event => { if (event.key === 'Escape') stop() }
    window.addEventListener('keydown', escape)
    return () => {
      unwatch()
      window.removeEventListener('keydown', escape)
    }
  }, [open, voice, stop])

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(position)) } catch { /* ignore */ }
  }, [position])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, busy])

  const defaultPosition = () => ({
    x: Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 392),
    y: Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 800) - 560)
  })

  async function submit(text = input, fromMic = false) {
    const question = String(text || '').trim()
    if (!question || request.current) return
    const controller = new AbortController()
    request.current = controller
    const finish = voice.beginTurn(fromMic)
    setBusy(true)
    setError('')
    setNavSteps([])
    setMessages(current => [...current, { role: 'user', content: question }])
    if (!fromMic) setInput('')
    try {
      const result = await paralegalAgent.ask({
        message: question, history: messages, voice: fromMic, signal: controller.signal,
        snapshot: typeof getSnapshot === 'function' ? getSnapshot() : [],
        onNavigate: action => {
          if (!controller.signal.aborted) setNavSteps(steps => [...steps, navLabel(action)])
        },
      })
      if (controller.signal.aborted) return
      setMessages(current => [...current, { role: 'assistant', content: result.text || '' }])
      finish(result)
    } catch (e) {
      if (controller.signal.aborted) return
      finish(null)
      setError(e.message || String(e))
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null
        setBusy(false)
      }
    }
  }

  function startDrag(event) {
    if (event.target.closest('button')) return
    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const originX = left
    const originY = top
    const onMove = (moveEvent) => setPosition({ x: originX + (moveEvent.clientX - startX), y: originY + (moveEvent.clientY - startY) })
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const pos = position || defaultPosition()
  const top = typeof window === 'undefined' ? pos.y : Math.max(8, Math.min(pos.y, window.innerHeight - (open ? 552 : 52)))
  const left = typeof window === 'undefined' ? pos.x : Math.max(8, Math.min(pos.x, window.innerWidth - (open ? 388 : 156)))
  const status = { listening: 'Listening…', speaking: 'Speaking…', waiting: 'Next question…', working: 'Working…' }[phase]

  return (
    <div style={{ position: 'fixed', zIndex: 9999, left, top, fontFamily: 'Arial' }}>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 999, border: '1px solid #93c5fd', background: '#2563eb', color: '#fff', fontWeight: 800, fontSize: 14, boxShadow: '0 8px 24px rgba(37, 99, 235, 0.35)', cursor: 'pointer' }}>
          <span aria-hidden>✦</span> AI Paralegal
        </button>
      ) : (
        <section aria-label="AI Paralegal" style={{ width: 380, maxWidth: 'calc(100vw - 16px)', maxHeight: 'min(544px, calc(100vh - 16px))', display: 'flex', flexDirection: 'column', borderRadius: 14, overflowY: 'auto', border: '1px solid #93c5fd', background: '#f8fbff', boxShadow: '0 16px 40px rgba(15, 23, 42, 0.28)' }}>
          <header onPointerDown={startDrag} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', background: '#eff6ff', borderBottom: '1px solid #dbeafe', cursor: 'grab', userSelect: 'none' }}>
            <span aria-hidden style={{ fontSize: 16 }}>✦</span>
            <strong style={{ fontSize: 15, flex: 1 }}>AI Paralegal</strong>
            <span style={{ fontSize: 11, color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: 999, padding: '2px 8px' }}>every page</span>
            <button type="button" onClick={() => { stop(); setOpen(false) }} aria-label="Collapse" style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '2px 4px' }}>—</button>
          </header>
          <div ref={scrollRef} style={{ flex: '1 1 auto', overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 90, maxHeight: 380 }}>
            {!messages.length && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {QUICK_PROMPTS.map((prompt) => (
                  <button key={prompt} type="button" disabled={busy} onClick={() => submit(prompt)} style={{ fontSize: 12, padding: '6px 9px' }}>{prompt}</button>
                ))}
              </div>
            )}
            {messages.map((item, index) => (
              <div key={`${item.role}-${index}`} style={{ alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', padding: '8px 10px', borderRadius: 10, whiteSpace: 'pre-wrap', background: item.role === 'user' ? '#dbeafe' : '#fff', border: '1px solid #dbe4ee' }}>
                <strong style={{ fontSize: 11, color: '#64748b' }}>{item.role === 'user' ? 'You' : 'Paralegal'}</strong>
                <div style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{item.content}</div>
              </div>
            ))}
            {busy && <div style={{ fontSize: 12, color: '#64748b' }}>Working…</div>}
          </div>
          {navSteps.length > 0 && (
            <div style={{ padding: '6px 12px', fontSize: 12, color: '#1d4ed8', borderTop: '1px solid #dbeafe', background: '#eff6ff' }}>
              {navSteps.slice(-3).map((step, i) => <div key={`${step}-${i}`}>▸ {step}</div>)}
            </div>
          )}
          {error && <p role="alert" style={{ color: '#b91c1c', margin: 0, padding: '0 12px 6px', fontSize: 12 }}>{error}</p>}
          <div style={{ background: '#eff6ff', borderTop: '1px solid #dbeafe', padding: '9px 12px', color: '#1e3a5f', fontSize: 12, lineHeight: 1.45 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <label><input type="checkbox" checked={replies} disabled={!hasSpeech || busy || active} onChange={e => voice.replies(e.target.checked)} /> Speak replies</label>
              <label><input type="checkbox" checked={continuous} disabled={!replies || !hasMic} onChange={e => voice.continuous(e.target.checked)} /> Continuous</label>
              <button type="button" disabled={!hasSpeech || busy || active} onClick={voice.test} style={{ marginLeft: 'auto', fontSize: 12 }}>Test audio</button>
            </div>
            {hasMic && <label style={{ display: 'block', margin: '4px 0' }}>
              <input type="checkbox" checked={network} disabled={busy || active} onChange={e => voice.network(e.target.checked)} /> Allow browser transcription (may send audio off device)
            </label>}
            <div>Check Bluetooth or speaker output. Others may hear replies. The mic submits automatically. Mio saves requests as assignments.</div>
            {continuous && <div>Tap the mic to start. It reopens after each spoken answer.</div>}
            {!hasMic && <div>Microphone unavailable. You can still type.</div>}
            {!hasSpeech && <div>Spoken replies unavailable in this browser.</div>}
            <div role="status" style={{ fontWeight: 700, color: '#1d4ed8' }}>{notice || status}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: 10, borderTop: '1px solid #dbeafe' }}>
            <button type="button" disabled={busy || !hasMic} onClick={() => listening ? stop() : voice.listen()} aria-pressed={listening} title="Speak your request"
              aria-label={listening ? 'Cancel listening' : speaking ? 'Interrupt and speak' : 'Speak your request'}
              style={{ border: '1px solid #93c5fd', background: listening ? '#fee2e2' : '#fff', borderRadius: 8, padding: '8px 10px', cursor: 'pointer' }}>
              {speaking ? '🎤 Interrupt' : '🎤'}
            </button>
            {(active || busy || replies || network) && <button type="button" onClick={stop} title="Stop voice and cancel the current request (Esc)" style={{ padding: 8, borderRadius: 8, border: '1px solid #fca5a5', background: '#fff1f2', color: '#991b1b', fontWeight: 700 }}>Stop</button>}
            <input value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit() } }} placeholder="Ask or navigate…" disabled={busy} style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
            <button type="button" onClick={() => submit()} disabled={busy || !input.trim()} style={{ background: '#2563eb', color: '#fff', fontWeight: 800, border: 'none', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}>
              {busy ? '…' : 'Ask'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
