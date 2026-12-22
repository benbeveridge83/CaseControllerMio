// Task + billing suggestions extracted from a confirmed recording.
//
// Produces proposed to-dos (promises, requests, deadlines, follow-ups) with a
// source timestamp, participant, and — only when the transcript states one — a
// proposed due date. A duration-based billing suggestion is offered for review.
// These are always suggestions pending the firm's existing approval workflow;
// nothing is created, sent, or filed automatically, and no deadline is fabricated.

import { CONFIDENCE_TIER } from './prediction.js'

const ACTION_VERBS = /\b(call|email|send|follow up|follow-up|confirm|prepare|draft|file|review|schedule|get back to|provide|update|submit|reschedule)\b/i

const RELATIVE_DUE = {
  tomorrow: 1, 'next week': 7, 'end of week': 5, monday: null, tuesday: null, wednesday: null,
  thursday: null, friday: null, saturday: null, sunday: null,
}

function parseDueDate(text, now = new Date()) {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)
  if (iso) return iso[1]
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/)
  if (slash) return `${slash[3]}-${String(slash[1]).padStart(2, '0')}-${String(slash[2]).padStart(2, '0')}`
  const lower = String(text).toLowerCase()
  for (const [phrase, days] of Object.entries(RELATIVE_DUE)) {
    if (!lower.includes(phrase)) continue
    if (days == null) continue
    const d = new Date(now); d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }
  return null
}

function splitSentences(text = '') {
  return String(text).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
}

// Deterministic extraction of actionable sentences + deadlines. A semantic pass
// (`complete`) can enrich this; it never replaces the source timestamps.
export function extractSuggestions({ recording = {}, complete = null, now = new Date() } = {}) {
  const segments = recording.transcript || []
  const out = []
  const seen = new Set()
  for (const seg of segments) {
    const text = String(seg.text || '')
    if (!ACTION_VERBS.test(text)) continue
    for (const sentence of splitSentences(text)) {
      const key = sentence.toLowerCase().replace(/\s+/g, ' ').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      const due = parseDueDate(sentence, now)
      const verbMatch = sentence.match(ACTION_VERBS)
      out.push({
        suggestion: sentence,
        participant: seg.speaker || null,
        sourceTimestamp: seg.startSec ?? null,
        proposedDueDate: due,
        kind: due ? 'deadline' : 'follow_up',
        evidence: [{ type: 'transcript', segment: { startSec: seg.startSec ?? null, endSec: seg.endSec ?? null } }],
        verb: verbMatch ? verbMatch[1].toLowerCase() : null,
      })
    }
  }
  return out
}

// A duration-based billing suggestion for review; never auto-applied, so the
// firm's existing duplicate-time-entry safeguards still run.
export function suggestBilling({ recording = {} } = {}) {
  const durationSec = Number(recording.durationSec) || 0
  if (durationSec <= 0) return null
  return {
    description: `Recorded ${recording.direction || 'call'}: ${recording.title || 'recording'} (review + follow-up)`,
    durationSec,
    durationMinutes: Math.round((durationSec / 60) * 10) / 10,
    sourceTimestamp: null,
    kind: 'billing',
    evidence: [{ type: 'recording', startedAt: recording.startedAt || null }],
  }
}

// Duplicate detection against existing titles (normalized, case-insensitive).
export function dedupeSuggestions(suggestions = [], existingTitles = []) {
  const seen = new Set((existingTitles || []).map((t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim()))
  return (suggestions || []).filter((s) => {
    const key = String(s.suggestion || '').toLowerCase().replace(/\s+/g, ' ').trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Confidence-tier label used when persisting task suggestions for the AI Paralegal.
export function suggestionTier(suggestion) {
  if (suggestion?.proposedDueDate) return CONFIDENCE_TIER.HIGH
  if (suggestion?.kind === 'deadline') return CONFIDENCE_TIER.MEDIUM
  return CONFIDENCE_TIER.LOW
}
