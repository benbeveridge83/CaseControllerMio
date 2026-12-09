import { useState } from 'react'
// Fixed to the viewport so navigation remains available while the page scrolls.
export default function FloatingContents({ label, title, children }) {
  const [collapsed, setCollapsed] = useState(false)
  return <aside className={`mio-email-floating-contents ${collapsed ? 'collapsed' : ''}`}>
    <nav className="mio-email-matter-index" aria-label={label}>
      <header><h3>{title}</h3><button aria-label={collapsed ? `Expand ${title} contents` : `Collapse ${title} contents`} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? '+' : '−'}</button></header>
      <div hidden={collapsed}>{children}</div>
    </nav>
  </aside>
}
export function contentsJump(event, id) { event.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
