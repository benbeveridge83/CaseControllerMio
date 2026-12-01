import { useState } from 'react'

export default function ServiceInboxMatterSelect({ matters, value, formatMatter, onChange }) {
  const [expanded, setExpanded] = useState(false)
  const choices = expanded ? matters : matters.filter(matter => String(matter.id) === String(value))

  return (
    <select
      aria-label="Matched matter"
      value={value}
      onFocus={() => setExpanded(true)}
      onPointerDown={() => setExpanded(true)}
      onBlur={() => setExpanded(false)}
      onChange={event => onChange(event.target.value)}
      style={{ width: '100%' }}
    >
      <option value="">Needs matter match</option>
      {choices.map(matter => <option key={matter.id} value={matter.id}>{formatMatter(matter)}</option>)}
    </select>
  )
}
