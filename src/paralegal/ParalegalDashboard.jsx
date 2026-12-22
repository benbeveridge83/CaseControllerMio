import { useState, useEffect, useRef } from 'react'
import { createVoiceSession } from './voiceSession.js'
import { paralegalAgent } from './agent-client.js'
import { paralegalWork } from './paralegal-work-client.js'
import ComputerUsePanel from './ComputerUsePanel.jsx'

const QUICK_PROMPTS = [
  'What matters need my attention?',
  'Which matters are waiting on the court?',
  'List my court portals.',
  'What is the next step on this matter?',
]

const TABS = ['Chat', 'Assignments', 'Billing Review', 'Activity History', 'Briefing']
const STATUS_LABEL = { proposed: 'Proposed', approved: 'Approved', rejected: 'Rejected', nonbillable: 'Non-billable' }

export default function ParalegalDashboard({ getSnapshot }) {
  const [tab, setTab] = useState('Chat')
  const [messages, setMessages] = useState([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(null)
  const [usage, setUsage] = useState(null)
  const [testResult, setTestResult] = useState(null)
  const abortRef = useRef(null)
  const [dictated, setDictated] = useState(false)
  const [audio, setAudio] = useState(null)
  const [voice] = useState(() => createVoiceSession(setAudio, text => {
    setDictated(true)
    setMessage(m => (m ? m + ' ' : '') + text)
  }))
  const listening = audio?.phase === 'listening'
  const speaking = audio?.phase === 'speaking'
  const hasMic = typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition)
  useEffect(() => voice.watch(), [voice])
  const [assignments, setAssignments] = useState([])
  const [items, setItems] = useState([])
  const [activities, setActivities] = useState([])
  const [activity, setActivity] = useState(null)
  const [workError, setWorkError] = useState('')
  const [newInstruction, setNewInstruction] = useState('')
  const [briefing, setBriefing] = useState(null)

  async function loadStatus() { try { setStatus(await paralegalAgent.providerStatus()) } catch { setStatus(null) } }
  async function testConnection() { setBusy(true); setTestResult(null); setError(''); try { setTestResult(await paralegalAgent.connectionTest()) } catch (e) { setError(e.message || String(e)) } finally { setBusy(false) } }
  useEffect(() => { void loadStatus() }, [])

  async function loadWork() {
    try { const { assignments: a, items: i } = await paralegalWork.assignments(); const acts = await paralegalWork.billing(); setAssignments(a); setItems(i); setActivities(acts) } catch (e) { setWorkError(e.message || String(e)) }
  }
  useEffect(() => { void loadWork() }, [tab])
  async function loadActivity() { try { setActivity(await paralegalWork.activity('')) } catch (e) { setWorkError(e.message || String(e)) } }
  useEffect(() => { if (tab === 'Activity History') void loadActivity() }, [tab])
  async function loadBriefing() { try { setBriefing(await paralegalWork.briefing()) } catch (e) { setWorkError(e.message || String(e)) } }
  useEffect(() => { if (tab === 'Briefing') void loadBriefing() }, [tab])
  async function splitBilling(id) { setWorkError(''); try { await paralegalWork.splitBilling(id, 2); await loadWork() } catch (e) { setWorkError(e.message || String(e)) } }
  async function createAssignment() {
    const instruction = newInstruction.trim()
    if (!instruction) return
    setWorkError(''); setBusy(true)
    try { await paralegalWork.createAssignment(instruction); setNewInstruction(''); await loadWork() } catch (e) { setWorkError(e.message || String(e)) } finally { setBusy(false) }
  }
  async function reviewBilling(id, reviewStatus) {
    setWorkError('')
    try { await paralegalWork.reviewBilling(id, reviewStatus); await loadWork() } catch (e) { setWorkError(e.message || String(e)) }
  }
  function fmtMs(ms) { const m = Math.round((Number(ms) || 0) / 60000); return m ? `${m}m` : '0m' }

  async function submit(text = message) {
    const question = String(text || '').trim()
    if (!question || busy) return
    const fromMic = dictated
    setDictated(false)
    if (speaking || listening) voice.stop()
    setBusy(true); setError(''); setUsage(null)
    const prior = messages
    setMessages((current) => [...current, { role: 'user', content: question }])
    setMessage('')
    abortRef.current = new AbortController()
    try {
      const snapshot = typeof getSnapshot === 'function' ? getSnapshot() : []
      const result = await paralegalAgent.ask({ message: question, voice: fromMic, history: prior, snapshot, signal: abortRef.current.signal })
      const toolSteps = (result.steps || []).filter((s) => s.toolCalls && s.toolCalls.length).map((s) => `• ${s.toolCalls.join(', ')}`).join('\n')
      const content = (result.text || '') + (toolSteps ? `\n\nTools used:\n${toolSteps}` : '')
      setMessages((current) => [...current, { role: 'assistant', content }])
      setUsage(result.usage || null)
      void loadWork()
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR')) setMessages((current) => [...current, { role: 'assistant', content: 'Stopped.' }])
      else setError(e.message || String(e))
    } finally { setBusy(false); abortRef.current = null }
  }

  function stop() {
    voice.stop()
    abortRef.current?.abort()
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

    <div style={{ display: 'flex', gap: 4, padding: '8px 14px', borderBottom: '1px solid #dbeafe', flexWrap: 'wrap' }}>
      {TABS.map((t) => <button type="button" key={t} onClick={() => { voice.stop(); setTab(t) }} style={{ fontSize: 12, fontWeight: tab === t ? 800 : 500, background: tab === t ? '#2563eb' : '#eef2f7', color: tab === t ? '#fff' : '#334155', border: '1px solid #cbd5e1', borderRadius: 6, padding: '5px 10px' }}>{t}</button>)}
    </div>

    {workError && <p style={{ padding: '0 14px', color: '#b91c1c', fontSize: 12 }}>{workError}</p>}

    {tab === 'Chat' && <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      {error && <p role="alert" style={{ color: '#b91c1c', margin: 0 }}>{error}</p>}
      {testResult && <p style={{ margin: 0, fontSize: 11, color: testResult.ok ? '#15803d' : '#b91c1c' }}>{testResult.ok ? `✓ Connected · ${testResult.model || ''} · ${testResult.latencyMs}ms` : `Connection failed: ${testResult.error || ''}`}</p>}
      {!messages.length && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {QUICK_PROMPTS.map((prompt) => <button type="button" key={prompt} disabled={busy} onClick={() => void submit(prompt)} style={{ fontSize: 12 }}>{prompt}</button>)}
      </div>}
      <div style={{ maxHeight: 380, overflowY: 'auto', display: 'grid', gap: 8 }}>
        {messages.map((item, index) => <div key={`${item.role}-${index}`} style={{ justifySelf: item.role === 'user' ? 'end' : 'start', maxWidth: '92%', padding: '8px 10px', borderRadius: 10, whiteSpace: 'pre-wrap', background: item.role === 'user' ? '#dbeafe' : '#fff', border: '1px solid #dbe4ee' }}>
          <strong style={{ fontSize: 11, color: '#64748b' }}>{item.role === 'user' ? 'You' : 'Paralegal'}</strong>
          {item.role === 'assistant' && window.speechSynthesis && <button type="button" onClick={() => voice.read(item.content)} style={{ float: 'right', fontSize: 11 }} title="Read aloud">🔊</button>}
          <div>{item.content}</div>
        </div>)}
      </div>
      {audio?.notice && <div role="status">{audio.notice}</div>}
      {hasMic && <label style={{ fontSize: 12 }}><input type="checkbox" checked={audio?.network || false} disabled={listening || speaking} onChange={e => voice.network(e.target.checked)} /> Allow browser transcription (may send audio off device)</label>}
      {usage && <div style={{ fontSize: 11, color: '#64748b' }}>Tokens: {usage.inputTokens || 0} in / {usage.outputTokens || 0} out · Requests: {usage.requests || 0}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={message} onChange={e => { if (!e.target.value) setDictated(false); setMessage(e.target.value) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit() } }} placeholder="Ask Paralegal…" disabled={busy} style={{ flex: 1 }} />
        <button type="button" onClick={() => listening ? voice.stop() : voice.listen()} disabled={busy || !hasMic} title="Speak" style={{ background: listening ? '#b91c1c' : '#eef2f7', fontWeight: 800 }}>{listening ? '◼' : '🎤'}</button>
        <button type="button" onClick={() => void submit()} disabled={busy || !message.trim()} style={{ background: '#2563eb', color: '#fff', fontWeight: 800 }}>{busy ? 'Working…' : 'Ask'}</button>
        {(busy || speaking) && <button type="button" onClick={stop} style={{ background: '#b91c1c', color: '#fff', fontWeight: 800 }}>Stop</button>}
      </div>
    </div>}

    {tab === 'Assignments' && <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={newInstruction} onChange={(e) => setNewInstruction(e.target.value)} placeholder="New assignment instruction…" style={{ flex: 1 }} />
        <button type="button" onClick={() => void createAssignment()} disabled={busy || !newInstruction.trim()} style={{ background: '#2563eb', color: '#fff', fontWeight: 800 }}>Create</button>
      </div>
      {!assignments.length && <p style={{ fontSize: 12, color: '#64748b' }}>No assignments yet. Assignments are created automatically when you ask Paralegal to do something.</p>}
      {assignments.map((a) => <div key={a.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, background: '#fff' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{a.instruction}</strong>
          <span style={{ fontSize: 11, fontWeight: 800, color: a.status === 'completed' ? '#15803d' : a.status === 'error' ? '#b91c1c' : a.status === 'cancelled' ? '#64748b' : '#b45309' }}>{a.status}</span>
        </div>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{a.matterIds && a.matterIds.length ? `Matters: ${a.matterIds.join(', ')}` : 'No matter specified'} · {a.createdAt ? new Date(a.createdAt).toLocaleString() : ''}</div>
        {a.completionSummary && <div style={{ fontSize: 12, marginTop: 6, whiteSpace: 'pre-wrap' }}>{a.completionSummary}</div>}
        {a.error && <div style={{ fontSize: 12, marginTop: 6, color: '#b91c1c' }}>{a.error}</div>}
        {(a.status === 'running' || a.status === 'pending') && <button type="button" style={{ fontSize: 11, marginTop: 8 }} onClick={async () => { await paralegalWork.cancelAssignment(a.id); void loadWork() }}>Cancel</button>}
        {items.filter((i) => i.assignmentId === a.id).map((i) => <div key={i.id} style={{ fontSize: 11, color: '#475569', marginTop: 4, paddingLeft: 12 }}>· {i.description} — {i.status}</div>)}
      </div>)}
    </div>}

    {tab === 'Billing Review' && <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      <p style={{ fontSize: 12, color: '#475569', margin: 0 }}>Proposed billing activities awaiting review. Approving records the activity for billing; AI time is never auto-posted as attorney time.</p>
      {!activities.length && <p style={{ fontSize: 12, color: '#64748b' }}>No proposed billing activities yet.</p>}
      {activities.map((b) => <div key={b.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, background: b.reviewStatus === 'proposed' ? '#fffbeb' : '#fff' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{b.description}</strong>
          <span style={{ fontSize: 11, fontWeight: 800, color: b.reviewStatus === 'proposed' ? '#b45309' : b.reviewStatus === 'approved' ? '#15803d' : '#64748b' }}>{STATUS_LABEL[b.reviewStatus] || b.reviewStatus}</span>
        </div>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>Matter: {b.matterId || '—'} · AI duration: {fmtMs(b.aiDurationMs)} · Suggested billable: {b.suggestedDurationMs ? fmtMs(b.suggestedDurationMs) : 'unset'} · {b.durationBasis || ''}</div>
        {b.duplicateOfExisting && <div style={{ fontSize: 11, color: '#b45309', marginTop: 2 }}>⚠ Possible duplicate of an existing billing entry</div>}
        {b.reviewStatus === 'proposed' && <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
          <button type="button" style={{ fontSize: 11, background: '#15803d', color: '#fff' }} onClick={() => void reviewBilling(b.id, 'approved')}>Approve</button>
          <button type="button" style={{ fontSize: 11, background: '#b91c1c', color: '#fff' }} onClick={() => void reviewBilling(b.id, 'rejected')}>Reject</button>
          <button type="button" style={{ fontSize: 11 }} onClick={() => void reviewBilling(b.id, 'nonbillable')}>Non-billable</button>
          <button type="button" style={{ fontSize: 11 }} onClick={() => void splitBilling(b.id)}>Split</button>
        </div>}
      </div>)}
    </div>}

    {tab === 'Activity History' && <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      {!activity && <p style={{ fontSize: 12, color: '#64748b' }}>Loading activity…</p>}
      {activity && <>
        {!activity.assignments.length && !activity.billing.length && <p style={{ fontSize: 12, color: '#64748b' }}>No recorded activity yet.</p>}
        {activity.assignments.map((a) => <div key={a.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, background: '#fff', fontSize: 12 }}>
          <strong>{a.instruction}</strong> <span style={{ color: '#64748b' }}>— {a.status}</span>
          <div style={{ color: '#64748b', fontSize: 11 }}>{a.createdAt ? new Date(a.createdAt).toLocaleString() : ''}</div>
        </div>)}
        {activity.billing.map((b) => <div key={b.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, background: '#fff', fontSize: 12 }}>
          <strong>{b.description}</strong> <span style={{ color: '#64748b' }}>— {STATUS_LABEL[b.reviewStatus] || b.reviewStatus}</span>
          <div style={{ color: '#64748b', fontSize: 11 }}>Suggested billable: {fmtMs(b.suggestedDurationMs)} · AI: {fmtMs(b.aiDurationMs)}</div>
        </div>)}
      </>}
    </div>}

    {tab === 'Briefing' && <div style={{ padding: 14, display: 'grid', gap: 10 }}>
      {!briefing && <p style={{ fontSize: 12, color: '#64748b' }}>Loading briefing…</p>}
      {briefing && <>
        <strong style={{ fontSize: 13 }}>Daily briefing</strong>
        <div style={{ fontSize: 12 }}>Working on: <strong>{briefing.workingOn?.length || 0}</strong> open assignments</div>
        <div style={{ fontSize: 12 }}>Waiting on court responses: <strong>{briefing.waitingOnCourt?.length || 0}</strong></div>
        <div style={{ fontSize: 12 }}>Follow-up due today: <strong>{briefing.followUpToday?.length || 0}</strong></div>
        <div style={{ fontSize: 12 }}>Needs your approval (billing): <strong>{briefing.billingReviewCount || 0}</strong></div>
        <div style={{ fontSize: 12 }}>Completed yesterday: <strong>{briefing.completedYesterday?.length || 0}</strong></div>
        {briefing.workingOn?.map((a) => <div key={a.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, background: '#fff', fontSize: 12 }}>
          <strong>{a.instruction}</strong> <span style={{ color: '#64748b' }}>— {a.status}{a.awaiting ? ` (awaiting ${a.awaiting})` : ''}</span>
        </div>)}
        {briefing.needsApproval?.map((b) => <div key={b.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, background: '#fff', fontSize: 12 }}>
          <strong>{b.description}</strong> <span style={{ color: '#b45309' }}>— proposed</span>
        </div>)}
      </>}
    </div>}

    <ComputerUsePanel />
  </section>
}
