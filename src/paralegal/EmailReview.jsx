import React from 'react'

export default function EmailReview({ review, onSend, onReject, busy }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #93c5fd', borderRadius: 8, padding: 10, margin: '6px 0' }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#1d4ed8', marginBottom: 6 }}>Review email draft</div>
      <div style={{ fontSize: 12 }}><strong>To:</strong> {(review.email?.to || []).join(', ')}</div>
      <div style={{ fontSize: 12 }}><strong>Subject:</strong> {review.email?.subject}</div>
      <div style={{ fontSize: 12, whiteSpace: 'pre-wrap', margin: '6px 0', maxHeight: 120, overflowY: 'auto', color: '#334155' }}>{review.email?.body}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" disabled={busy} onClick={() => onSend(review.id)} style={{ fontSize: 12, background: '#16a34a', color: '#fff', fontWeight: 700 }}>Approve &amp; send</button>
        <button type="button" disabled={busy} onClick={() => onReject(review.id)} style={{ fontSize: 12, background: '#fff', color: '#b91c1c', border: '1px solid #fecaca' }}>Reject</button>
      </div>
    </div>
  )
}
