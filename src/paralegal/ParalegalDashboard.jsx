import React, { useState, useEffect, useRef } from 'react'
import { paralegalAgent } from './agent-client.js'
import ComputerUsePanel from './ComputerUsePanel.jsx'

const QUICK_PROMPTS = [
  'What matters need my attention?',
  'Which matters are waiting on the court?',
  'List my court portals.',
  'What is the next step on this matter?',
]

export default function ParalegalDashboard({ getSnapshot }) {
  const [messages, setMessages] = useState([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(null)
  const [usage, setUsage] = useState(null)
  const [testResult, setTestResult] = useState(null)
  const abortRef = useRef(null)
  const recognitionRef = useRef(null)
  const [listening, setListening] = useState(false)

  async function loadStatus() { try { setStatus(await paralegalAgent.providerStatus()) } catch { setStatus(null) } }
  async function testConnection() { setBusy(true); setTestResult(null); setError(''); try { setTestResult(await paralegalAgent.connectionTest()) } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  useEffect(() => { void loadStatus() }, [])

  async function submit(text = message) {
    const question = String(text || '').trim()
    if (!question || busy) return
    setBusy(true); setError(''); setUsage(null)
    const prior = messages
    setMessages((current) => [...current, { role: 'user', content: question }])
    setMessage('')
    abortRef.current = new AbortController()
    try {
      const snapshot = typeof getSnapshot === 'function' ? getSnapshot() : []
      const result = await paralegalAgent.ask({ message: question, history: prior, snapshot, signal: abortRef.current.signal })
      const toolSteps = (result.steps || []).filter((s) => s.toolCalls && s.toolCalls.length)
        .map((s) => `• ${s.toolCalls.join(', ')}`).join('\n')
      const content = (result.text || '') + (toolSteps ? `\n\nTools used:\n${toolSteps}` : '')
      setMessages((current) => [...current, { role: 'assistant', content }])
      setUsage(result.usage || null)
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR')) setMessages((current) => [...current, { role: 'assistant', content: 'Stopped.' }])
      else setError(e.message || String(e))
    } finally { setBusy(false); abortRef.current = null }
  }

  function stop() { if (abortRef.current) abortRef.current.abort() }

  function toggleListening() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) { setError('Voice input is not supported in this browser.'); return }
    if (listening) { recognitionRef.current?.stop(); setListening(false); return }
    const recognition = new SR()
    recognition.lang = 'en-US'
    recognition.interimResults = false
    recognition.onresult = (event) => { const transcript = Array.from(event.results).map((r) => r[0].transcript).join(' '); setMessage((m) => (m ? m + ' ' : '') + transcript) }
    recognition.onerror = () => setListening(false)
    recognition.onend = () => setListening(false)
    recognitionRef.current = recognition
    setListening(true)
    recognition.start()
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(String(text || '').slice(0, 2000)))
  }

  const modelLabel = status ? (status.model || '') : ''

  return <section style={{ border: '1px solid #93c5fd', borderRadius: 12, background: '#f8fbff', overflow: 'hidden' }}>
    <div style={{ padding: '12px 14px', background: '#eff6ff', borderBottom: '1px solid #dbeafe', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <strong style={{ fontSize: 16 }}>Paralegal</strong>
        <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 800, color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: 999, padding: '2px 7px' }}>AI agent</span>
        {modelLabel && <span style={{ marginLeft: 8, fontSize: 11, color: '#475569' }}>{modelLabel}</span>}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {status ? <span style={{ fontSize: 11, color: status.gatewayConfigured ? '#15803d' : '#b45309' }}>{status.gatewayConfigured ? (status.confidentialityApproved ? '● connected · confidential' : '● connected') : '○ not configured'}</span> : <span style={{ fontSize: 11, color: '#64748b' }}>checking connection…</span>}
        <button type="button" onClick={() => void loadStatus()} disabled={busy} style={{ fontSize: 11 }}>Refresh</button>
        <button type="button" onClick={() => void testConnection()} disabled={busy} style={{ fontSize: 11 }}>Test connection</button>
      </div>
    </div>

    <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      {error && <p role="alert" style={{ color: '#b91c1c', margin: 0 }}>{error}</p>}
      {testResult && <p style={{ margin: 0, fontSize: 11, color: testResult.ok ? '#15803d' : '#b91c1c' }}>{testResult.ok ? `✓ Connected · ${testResult.model || ''} · ${testResult.latencyMs}ms` : `Connection failed: ${testResult.error || ''}`}</p>}
      {!messages.length && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {QUICK_PROMPTS.map((prompt) => <button type="button" key={prompt} disabled={busy} onClick={() => void submit(prompt)} style={{ fontSize: 12 }}>{prompt}</button>)}
      </div>}
      <div style={{ maxHeight: 380, overflowY: 'auto', display: 'grid', gap: 8 }}>
        {messages.map((item, index) => <div key={`${item.role}-${index}`} style={{ justifySelf: item.role === 'user' ? 'end' : 'start', maxWidth: '92%', padding: '8px 10px', borderRadius: 10, whiteSpace: 'pre-wrap', background: item.role === 'user' ? '#dbeafe' : '#fff', border: '1px solid #dbe4ee' }}>
          <strong style={{ fontSize: 11, color: '#64748b' }}>{item.role === 'user' ? 'You' : 'Paralegal'}</strong>
          {item.role === 'assistant' && <button type="button" onClick={() => speak(item.content)} style={{ float: 'right', fontSize: 11 }} title="Read aloud">🔊</button>}
          <div>{item.content}</div>
        </div>)}
      </div>
      {usage && <div style={{ fontSize: 11, color: '#64748b' }}>Tokens: {usage.inputTokens || 0} in / {usage.outputTokens || 0} out · Requests: {usage.requests || 0}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit() } }} placeholder="Ask Paralegal…" disabled={busy} style={{ flex: 1 }} />
        <button type="button" onClick={toggleListening} disabled={busy} title="Speak" style={{ background: listening ? '#b91c1c' : '#eef2f7', fontWeight: 800 }}>{listening ? '◼' : '🎤'}</button>
        <button type="button" onClick={() => void submit()} disabled={busy || !message.trim()} style={{ background: '#2563eb', color: '#fff', fontWeight: 800 }}>{busy ? 'Working…' : 'Ask'}</button>
        {busy && <button type="button" onClick={stop} style={{ background: '#b91c1c', color: '#fff', fontWeight: 800 }}>Stop</button>}
      </div>
    </div>
    <ComputerUsePanel />
  </section>
}
