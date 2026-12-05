import React, { useEffect, useState } from 'react'
import { paralegalActions } from './paralegal-actions-client.js'

const ACTION_LABELS = {
  email_prepare: 'Email drafted',
  email_send: 'Email sent',
  email_reject: 'Email rejected',
  calendar_create: 'Event created',
  calendar_update: 'Event updated',
}

export default function ActionHistory({ refreshKey }) {
  const [actions, setActions] = useState([])
  const [open, setOpen] = useState(false)

  async function load() {
    try { setActions(await paralegalActions.history()) } catch { setActions([]) }
  }

  useEffect(() => { void load() }, [refreshKey])

  if (!actions.length) return null

  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} style={{ fontSize: 12, color: '#2563eb', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
        {open ? '▾' : '▸'} Action history ({actions.length})
      </button>
      {open && (
        <div style={{ marginTop: 6, maxHeight: 180, overflowY: 'auto', display: 'grid', gap: 4 }}>
          {actions.map((a) => (
            <div key={a.id} style={{ fontSize: 12, padding: '6px 8px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6 }}>
              <strong>{ACTION_LABELS[a.action] || a.action}</strong>{' '}
              <span style={{ color: a.status === 'completed' ? '#15803d' : a.status === 'failed' ? '#b91c1c' : '#64748b' }}>{a.status}</span>
              <div style={{ color: '#64748b' }}>{a.created_at ? new Date(a.created_at).toLocaleString() : ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
