import { useEffect, useRef, useState } from 'react'
import { emailClient } from './emailClient.js'
import { mailboxLabel } from './presentation.js'

export default function FolderBrowser({ accounts, messages, onMessages, onContextChange, onCountChange = () => {}, totalCount = null, renderRow }) {
  const [account, setAccount] = useState(accounts[0])
  const [folder, setFolder] = useState({ id: 'inbox', name: 'Inbox' })
  const [folders, setFolders] = useState([])
  const [folderError, setFolderError] = useState('')
  const [messageError, setMessageError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingFolders, setLoadingFolders] = useState(true)
  const [folderInfo, setFolderInfo] = useState(null)
  const [nextPage, setNextPage] = useState('')
  const [revision, setRevision] = useState(0)
  const [children, setChildren] = useState({})
  const [expanded, setExpanded] = useState(new Set())
  const messageRequest = useRef(0), folderRequest = useRef(0)
  useEffect(() => {
    const requestId = ++folderRequest.current
    setLoadingFolders(true); setFolderError(''); setFolders([]); setChildren({}); setExpanded(new Set())
    emailClient.browseFolders(account).then(result => {
      if (requestId === folderRequest.current) setFolders(result.folders || [])
    }).catch(err => { if (requestId === folderRequest.current) setFolderError(err.message) }).finally(() => { if (requestId === folderRequest.current) setLoadingFolders(false) })
    return () => { ++folderRequest.current }
  }, [account, revision])
  useEffect(() => {
    const requestId = ++messageRequest.current
    onContextChange(); onMessages([]); onCountChange(null); setFolderInfo(null); setNextPage(''); setMessageError(''); setLoading(true)
    emailClient.browseMessages(account, folder.id).then(result => {
      if (requestId === messageRequest.current) { onMessages(result.messages || []); setFolderInfo(result.folder || null); onCountChange(result.folder?.totalItemCount ?? (result.messages || []).length); setNextPage(result.nextPage || '') }
    }).catch(err => { if (requestId === messageRequest.current) setMessageError(err.message) }).finally(() => { if (requestId === messageRequest.current) setLoading(false) })
    return () => { ++messageRequest.current }
  }, [account, folder.id, revision])
  async function loadMore() {
    if (loading || !nextPage) return
    const requestId = messageRequest.current
    setLoading(true); setMessageError('')
    try {
      const result = await emailClient.browseMessages(account, folder.id, nextPage)
      if (requestId !== messageRequest.current) return
      onMessages(current => [...new Map([...current, ...(result.messages || [])].map(m => [`${m.accountEmail}::${m.id}`, m])).values()])
      setNextPage(result.nextPage || '')
    } catch (err) { if (requestId === messageRequest.current) setMessageError(err.message) }
    finally { if (requestId === messageRequest.current) setLoading(false) }
  }
  async function toggleFolder(item) {
    if (expanded.has(item.id)) { setExpanded(current => new Set([...current].filter(id => id !== item.id))); return }
    setExpanded(current => new Set([...current, item.id]))
    if (children[item.id]) return
    const requestId = folderRequest.current
    try {
      const result = await emailClient.browseFolders(account, item.id)
      if (requestId === folderRequest.current) setChildren(current => ({ ...current, [item.id]: result.folders || [] }))
    } catch (err) { if (requestId === folderRequest.current) { setFolderError(err.message); setExpanded(current => new Set([...current].filter(id => id !== item.id))) } }
  }
  const folderRows = (items, depth = 0) => items.map(item => <div key={item.id}>
    <div className="mio-email-folder-nav-row" style={{ paddingLeft: depth * 16 }}>
      {item.childFolderCount > 0 ? <button aria-label={`${expanded.has(item.id) ? 'Collapse' : 'Expand'} ${item.name}`} onClick={() => toggleFolder(item)}>{expanded.has(item.id) ? '▾' : '▸'}</button> : <span className="mio-email-folder-spacer" />}
      <button aria-current={folder.id === item.id || (folder.id === 'inbox' && item.name.toLowerCase() === 'inbox') ? 'page' : undefined} onClick={() => setFolder(item)}>{item.name}<small>{item.totalItemCount ?? ''}</small></button>
    </div>
    {expanded.has(item.id) && (children[item.id] ? folderRows(children[item.id], depth + 1) : <small>Loading subfolders…</small>)}
  </div>)
  return <div className="mio-email-folder-browser">
    <aside className="mio-email-folder-sidebar"><label>Mailbox<select aria-label="Browse mailbox" value={account} onChange={e => { setAccount(e.target.value); setFolder({ id: 'inbox', name: 'Inbox' }) }}>{accounts.map(email => <option key={email} value={email}>{mailboxLabel(email)} — {email}</option>)}</select></label>
      <nav aria-label="Outlook folders">{loadingFolders ? <p>Loading folders…</p> : folderRows(folders.some(f => f.name.toLowerCase() === 'inbox') ? folders : [{ id: 'inbox', name: 'Inbox' }, ...folders])}</nav>
      {folderError && <p className="mio-email-error" role="alert">{folderError}</p>}
    </aside>
    <section className="mio-email-folder-content"><header><div><h3>{mailboxLabel(account)} / {folder.name}</h3><p>{account} · {messages.length} loaded{(totalCount ?? folderInfo?.totalItemCount) != null ? ` of ${totalCount ?? folderInfo.totalItemCount}` : ''} · Newest first</p></div><button disabled={loading} onClick={() => setRevision(v => v + 1)}>Refresh folder</button></header>
      <p className="mio-email-note">Direct folder view. Dashboard folder settings, matter filters, and category grouping do not apply.</p>
      {messageError && <p className="mio-email-error" role="alert">{messageError}</p>}
      {messages.map(renderRow)}
      {loading && <p role="status">Loading folder emails…</p>}
      {!loading && !messageError && !messages.length && <p>{folderInfo?.childFolderCount ? `No emails directly in this folder. Expand ${folder.name} on the left to browse its ${folderInfo.childFolderCount} subfolders.` : 'No emails in this folder.'}</p>}
      {nextPage && <button disabled={loading} onClick={loadMore}>Load more emails</button>}
    </section>
  </div>
}
