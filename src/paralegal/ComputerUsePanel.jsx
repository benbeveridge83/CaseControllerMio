import React, { useState, useRef } from 'react'
import { paralegalAgent } from './agent-client.js'

export default function ComputerUsePanel() {
  const [task, setTask] = useState('Open the synthetic court portal, search cause 12345-DR, and list the docket entries.')
  const [url, setUrl] = useState('')
  const [domains, setDomains] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('idle')
  const [elapsed, setElapsed] = useState(0)
  const [steps, setSteps] = useState([])
  const [screenshot, setScreenshot] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const abortRef = useRef(null)
  const timerRef = useRef(null)

  async function start() {
    if (busy) return
    setBusy(true); setStatus('running'); setError(''); setSteps([]); setScreenshot(''); setText(''); setElapsed(0)
    const startedAt = Date.now()
    timerRef.current = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    abortRef.current = new AbortController()
    try {
      const result = await paralegalAgent.computerUse({ task, url, domains: domains ? domains.split(',').map((s) => s.trim()).filter(Boolean) : undefined, signal: abortRef.current.signal })
      setText(result.text || '')
      setSteps(result.steps || [])
      setScreenshot(result.lastScreenshot || '')
      setStatus('done')
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR')) setStatus('stopped')
      else { setError(e.message || String(e)); setStatus('error') }
    } finally { clearInterval(timerRef.current); setBusy(false) }
  }

  function stop() { abortRef.current?.abort() }

  const [sandboxTestResult, setSandboxTestResult] = useState(null)
  async function testSandbox() {
    if (busy) return
    setBusy(true); setStatus('testing'); setError(''); setSandboxTestResult(null); setElapsed(0)
    const startedAt = Date.now()
    timerRef.current = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    try { setSandboxTestResult(await paralegalAgent.sandboxTest()) } catch (e) { setError(e.message || String(e)) } finally { clearInterval(timerRef.current); setBusy(false); setStatus('idle') }
  }

  return <section style={{ border: '1px solid #cbd5e1', borderRadius: 12, background: '#f8fafc', padding: 14, marginBottom: 16 }}>
    <strong>Computer Use — synthetic demo</strong>
    <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
      <input value={task} onChange={(e) => setTask(e.target.value)} placeholder="Task" />
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="URL (leave empty for the self-contained synthetic demo)" />
      <input value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="Allowed domains (comma-separated; blank = defaults)" />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="button" onClick={start} disabled={busy}>{busy ? 'Running…' : 'Start'}</button>
        {busy && <button type="button" onClick={stop} style={{ background: '#b91c1c', color: '#fff' }}>Stop</button>}
        <button type="button" onClick={testSandbox} disabled={busy}>Test Sandbox Connection</button>
        <span style={{ fontSize: 12, color: '#475569' }}>Status: {status} · {elapsed}s</span>
      </div>
      {sandboxTestResult && <div style={{ fontSize: 12, color: sandboxTestResult.ok ? '#15803d' : '#b91c1c', whiteSpace: 'pre-wrap' }}>{(sandboxTestResult.steps || []).join('\n')}{sandboxTestResult.error ? '\nError: ' + sandboxTestResult.error : ''}</div>}
      {error && <p role="alert" style={{ color: '#b91c1c', margin: 0 }}>{error}</p>}
      {screenshot && <img src={`data:image/png;base64,${screenshot}`} alt="Current screenshot" style={{ maxWidth: '100%', border: '1px solid #cbd5e1', borderRadius: 6 }} />}
      {text && <div style={{ whiteSpace: 'pre-wrap' }}>{text}</div>}
      {steps.length > 0 && <div style={{ fontSize: 12 }}>
        <strong>Action history</strong>
        {steps.map((s, i) => <div key={i}>{i + 1}. {s.action}</div>)}
      </div>}
    </div>
  </section>
}
