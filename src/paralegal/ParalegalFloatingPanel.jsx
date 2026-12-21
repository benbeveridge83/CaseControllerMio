import React, { useState, useRef, useEffect } from 'react'
import { paralegalAgent } from './agent-client.js'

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
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const [navSteps, setNavSteps] = useState([])
  const scrollRef = useRef(null)
  const recognitionRef = useRef(null)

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

  function submit(text = input) {
    const question = String(text || '').trim()
    if (!question || busy) return
    setBusy(true)
    setError('')
    setNavSteps([])
    const prior = messages
    setMessages((current) => [...current, { role: 'user', content: question }])
    setInput('')
    const snapshot = typeof getSnapshot === 'function' ? getSnapshot() : []
    paralegalAgent.ask({
      message: question,
      history: prior,
      snapshot,
      onNavigate: (action) => setNavSteps((steps) => [...steps, navLabel(action)])
    }).then((result) => {
      setMessages((current) => [...current, { role: 'assistant', content: result.text || '' }])
    }).catch((e) => {
      setError(e.message || String(e))
    }).finally(() => setBusy(false))
  }

  function toggleVoice() {
    const SpeechRecognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null
    if (!SpeechRecognition) { setError('Voice input is not supported in this browser.'); return }
    if (listening) { recognitionRef.current?.stop(); setListening(false); return }
    const recognition = new SpeechRecognition()
    recognition.lang = 'en-US'
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || ''
      if (transcript) submit(transcript)
    }
    recognition.onerror = (event) => { setError(`Voice input failed: ${event?.error || 'unknown error'}`); setListening(false) }
    recognition.onend = () => setListening(false)
    recognitionRef.current = recognition
    setListening(true)
    recognition.start()
  }

  function startDrag(event) {
    if (event.target.closest('button')) return
    event.preventDefault()
    const pos = position || defaultPosition()
    const startX = event.clientX
    const startY = event.clientY
    const originX = pos.x
    const originY = pos.y
    const onMove = (moveEvent) => setPosition({ x: originX + (moveEvent.clientX - startX), y: originY + (moveEvent.clientY - startY) })
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const pos = position || defaultPosition()

  return (
    <div style={{ position: 'fixed', zIndex: 9999, left: pos.x, top: pos.y, fontFamily: 'Arial' }}>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 999, border: '1px solid #93c5fd', background: '#2563eb', color: '#fff', fontWeight: 800, fontSize: 14, boxShadow: '0 8px 24px rgba(37, 99, 235, 0.35)', cursor: 'pointer' }}>
          <span aria-hidden>✦</span> AI Paralegal
        </button>
      ) : (
        <section aria-label="AI Paralegal" style={{ width: 380, maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 16px)', display: 'flex', flexDirection: 'column', borderRadius: 14, overflow: 'hidden', border: '1px solid #93c5fd', background: '#f8fbff', boxShadow: '0 16px 40px rgba(15, 23, 42, 0.28)' }}>
          <header onPointerDown={startDrag} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', background: '#eff6ff', borderBottom: '1px solid #dbeafe', cursor: 'grab', userSelect: 'none' }}>
            <span aria-hidden style={{ fontSize: 16 }}>✦</span>
            <strong style={{ fontSize: 15, flex: 1 }}>AI Paralegal</strong>
            <span style={{ fontSize: 11, color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: 999, padding: '2px 8px' }}>every page</span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Collapse" style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '2px 4px' }}>—</button>
          </header>
          <div ref={scrollRef} style={{ flex: '1 1 auto', overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 160, maxHeight: 380 }}>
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
                <div style={{ fontSize: 13 }}>{item.content}</div>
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
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: 10, borderTop: '1px solid #dbeafe' }}>
            <button type="button" onClick={toggleVoice} aria-pressed={listening} title="Speak your request" style={{ border: listening ? '1px solid #2563eb' : '1px solid #cbd5e1', background: listening ? '#2563eb' : '#fff', color: listening ? '#fff' : '#0f172a', borderRadius: 8, padding: '8px 10px', cursor: 'pointer', fontWeight: 800 }}>
              {listening ? '●' : '🎤'}
            </button>
            <input value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit() } }} placeholder="Ask or navigate…" disabled={busy} style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
            <button type="button" onClick={() => submit()} disabled={busy || !input.trim()} style={{ background: '#2563eb', color: '#fff', fontWeight: 800, border: 'none', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}>
              {busy ? '…' : 'Ask'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
