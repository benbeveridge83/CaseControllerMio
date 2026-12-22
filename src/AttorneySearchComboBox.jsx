import React, { useEffect, useMemo, useRef, useState } from 'react'
import { attorneyDisplayName, filterAttorneyDirectory } from './partyCell.js'

// Searchable attorney picker for the Litigation Parties editor. Shows and sorts names
// "Last Name, First Name", filters by partial first or last name as the user types,
// tolerates case/punctuation, supports keyboard selection (arrows + Enter + Escape),
// and returns the directory row's stable id so identical names never link the wrong
// person. It does not create or duplicate attorney records.
export default function AttorneySearchComboBox({ value = '', directory = [], placeholder = 'Search attorneys…', onSelect, allowClear = true }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const inputRef = useRef(null)
  const rootRef = useRef(null)

  const selected = useMemo(
    () => (Array.isArray(directory) ? directory : []).find((item) => String(item.id) === String(value)) || null,
    [directory, value]
  )

  useEffect(() => {
    setQuery(selected ? attorneyDisplayName(selected.name) : '')
    setHighlight(0)
  }, [value, selected])

  const matches = useMemo(() => filterAttorneyDirectory(query, directory), [query, directory])

  useEffect(() => {
    if (!open) return
    const onDocClick = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  const choose = (item) => {
    onSelect(item ? item.id : '')
    setOpen(false)
    setHighlight(0)
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setHighlight((current) => Math.min(current + 1, Math.max(0, matches.length - 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((current) => Math.max(0, current - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (open && matches[highlight]) choose(matches[highlight])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          ref={inputRef}
          value={query}
          placeholder={placeholder}
          aria-label="Attorney"
          autoComplete="off"
          onFocus={() => { setOpen(true); setHighlight(0) }}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setHighlight(0) }}
          onKeyDown={onKeyDown}
          style={{ flex: 1 }}
        />
        {allowClear && value ? (
          <button type="button" title="Unlink attorney" onClick={() => choose(null)}>Unlink</button>
        ) : null}
      </div>
      {open && (
        <ul
          role="listbox"
          style={{
            position: 'absolute', zIndex: 10, left: 0, right: 0, margin: '2px 0 0',
            padding: 0, listStyle: 'none', background: '#fff', border: '1px solid #cbd5e1',
            borderRadius: 6, maxHeight: 220, overflowY: 'auto', boxShadow: '0 4px 12px rgba(15,23,42,0.12)'
          }}
        >
          {!matches.length && (
            <li style={{ padding: '6px 8px', color: '#64748b', fontSize: 12 }}>No attorneys match “{query}”.</li>
          )}
          {matches.map((item, index) => (
            <li
              key={item.id}
              role="option"
              aria-selected={String(item.id) === String(value)}
              onMouseDown={(event) => { event.preventDefault(); choose(item) }}
              onMouseEnter={() => setHighlight(index)}
              style={{
                padding: '6px 8px', cursor: 'pointer', fontSize: 12,
                background: index === highlight ? '#e0f2fe' : (String(item.id) === String(value) ? '#f1f5f9' : 'transparent')
              }}
            >
              <strong>{attorneyDisplayName(item.name)}</strong>
              {item.firm ? <span style={{ color: '#64748b' }}> — {item.firm}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
