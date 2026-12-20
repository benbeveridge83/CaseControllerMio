import React, { useState, useEffect } from 'react'
import { paralegalWork } from './paralegal-work-client.js'

const STATUS_LABEL = { proposed: 'Proposed', approved: 'Approved', rejected: 'Rejected', nonbillable: 'Non-billable' }
const ASSIGNMENT_COLOR = { completed: '#15803d', error: '#b91c1c', cancelled: '#64748b', awaiting: '#b45309', in_progress: '#1d4ed8' }
function fmtMs(ms) { const m = Math.round((Number(ms) || 0) / 60000); return m ? `${m}m` : '0m' }

function Card({ children, tone = '#fff' }) {
  return <section style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, background: tone }}>{children}</section>
}

function Section({ title, count, children, empty }) {
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 13 }}>{title}</strong>
        <span style={{ fontSize: 11, fontWeight: 800, color: '#64748b' }}>{count}</span>
      </div>
      {children}
      {empty && <p style={{ fontSize: 12, color: '#64748b', margin: 0 }}>Nothing recorded yet.</p>}
    </Card>
  )
}

export default function MatterParalegalActivity({ matterId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setError(''); setData(null)
    if (!matterId) return undefined
    paralegalWork.activity(matterId)
      .then((d) => { if (active) setData(d) })
      .catch((e) => { if (active) setError(e.message || String(e)) })
    return () => { active = false }
  }, [matterId])

  if (error) return <p role="alert" style={{ color: '#b91c1c', fontSize: 12 }}>{error}</p>
  if (!data) return <p style={{ fontSize: 12, color: '#64748b' }}>Loading Paralegal activity…</p>

  const assignments = data.assignments || []
  const items = data.items || []
  const billing = data.billing || []
  const completed = assignments.filter((a) => a.status === 'completed')
  const followUps = assignments.filter((a) => a.status === 'awaiting' || a.followUpDate)
  const proposed = billing.filter((b) => b.reviewStatus === 'proposed')

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
        {[
          ['Assignments', assignments.length],
          ['Completed', completed.length],
          ['Follow-ups', followUps.length],
          ['Proposed billing', proposed.length],
        ].map(([label, value]) => (
          <Card key={label} tone="#eff6ff">
            <div style={{ fontSize: 12, color: '#64748b' }}>{label}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#1d4ed8' }}>{value}</div>
          </Card>
        ))}
      </div>

      <Section title="Assignments" count={assignments.length} empty={!assignments.length}>
        {assignments.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <strong>{a.instruction}</strong>
              <span style={{ fontSize: 11, fontWeight: 800, color: ASSIGNMENT_COLOR[a.status] || '#475569' }}>{a.status}</span>
            </div>
            {a.awaiting && <div style={{ color: '#b45309', marginTop: 2 }}>Awaiting: {a.awaiting}{a.nextAction ? ` → ${a.nextAction}` : ''}</div>}
            {a.followUpDate && <div style={{ color: '#64748b', marginTop: 2 }}>Follow-up due {new Date(a.followUpDate).toLocaleString()}</div>}
            {a.completionSummary && <div style={{ marginTop: 4, whiteSpace: 'pre-wrap', color: '#334155' }}>{a.completionSummary}</div>}
            {items.filter((i) => i.assignmentId === a.id).map((i) => <div key={i.id} style={{ paddingLeft: 12, color: '#64748b', marginTop: 2 }}>· {i.description} — {i.status}</div>)}
          </div>
        ))}
      </Section>

      <Section title="Follow-ups" count={followUps.length} empty={!followUps.length}>
        {followUps.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0', fontSize: 12 }}>
            <strong>{a.instruction}</strong>
            <div style={{ color: '#b45309', marginTop: 2 }}>{a.awaiting || 'Follow-up scheduled'}{a.nextAction ? ` → ${a.nextAction}` : ''}</div>
            {a.followUpDate && <div style={{ color: '#64748b' }}>Due {new Date(a.followUpDate).toLocaleString()}</div>}
          </div>
        ))}
      </Section>

      <Section title="Proposed billing activities" count={billing.length} empty={!billing.length}>
        {billing.map((b) => (
          <div key={b.id} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0', fontSize: 12, background: b.reviewStatus === 'proposed' ? '#fffbeb' : 'transparent' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <strong>{b.description}</strong>
              <span style={{ fontSize: 11, fontWeight: 800, color: b.reviewStatus === 'proposed' ? '#b45309' : b.reviewStatus === 'approved' ? '#15803d' : '#64748b' }}>{STATUS_LABEL[b.reviewStatus] || b.reviewStatus}</span>
            </div>
            <div style={{ color: '#64748b', marginTop: 2 }}>Suggested billable: {fmtMs(b.suggestedDurationMs)} · AI time: {fmtMs(b.aiDurationMs)}</div>
          </div>
        ))}
      </Section>

      <Section title="Completed work" count={completed.length} empty={!completed.length}>
        {completed.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0', fontSize: 12 }}>
            <strong>{a.instruction}</strong>
            {a.completionSummary && <div style={{ whiteSpace: 'pre-wrap', color: '#334155', marginTop: 2 }}>{a.completionSummary}</div>}
            {a.completedAt && <div style={{ color: '#64748b', marginTop: 2 }}>{new Date(a.completedAt).toLocaleString()}</div>}
          </div>
        ))}
      </Section>
    </div>
  )
}
