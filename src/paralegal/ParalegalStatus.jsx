import React, { useEffect, useState } from 'react'
import { paralegalActions } from './paralegal-actions-client.js'

const LABELS = { ai: 'AI provider', outlook: 'Outlook', calendar: 'Calendar', database: 'Database' }

export default function ParalegalStatus() {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)

  async function load() {
    try { setStatus(await paralegalActions.status()) } catch { setStatus(null) } finally { setLoading(false) }
  }

  useEffect(() => { void load() }, [])

  if (loading) return <div style={{ fontSize: 12, color: '#64748b' }}>Checking services…</div>

  const entries = status ? Object.entries(status) : []
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 10px' }}>
      {entries.map(([key, ok]) => (
        <span key={key} title={ok ? 'operational' : 'not connected / not configured'} style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, border: '1px solid', color: ok ? '#15803d' : '#b45309', background: ok ? '#f0fdf4' : '#fffbeb', borderColor: ok ? '#bbf7d0' : '#fde68a' }}>
          {ok ? '●' : '○'} {LABELS[key] || key}
        </span>
      ))}
      <button type="button" onClick={() => void load()} style={{ fontSize: 11, border: 0, background: 'none', color: '#2563eb', cursor: 'pointer' }}>Refresh</button>
    </div>
  )
}
