import { DrawnSignaturePreview } from './SignaturePad.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { FIELD_TYPES, MAX_FIELDS } from './model.js'

GlobalWorkerOptions.workerSrc = pdfWorker
const clamp = (number, low, high) => Math.min(high, Math.max(low, number))
const percent = number => number * 100 + '%'

function SignaturePage({ document, index, scrollRoot, fields, values, signers, editing, selected,
  onSelect, onAdd, onChangeBox, onRemove, onPageReady }) {
  const [near, setNear] = useState(false)
  const [size, setSize] = useState(null)
  const [rendered, setRendered] = useState(false)
  const [error, setError] = useState('')
  const wrapper = useRef(null)
  const canvas = useRef(null)
  const surface = useRef(null)
  const drag = useRef(null)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: scrollRoot.current, rootMargin: '650px 0px',
    })
    observer.observe(wrapper.current)
    return () => observer.disconnect()
  }, [scrollRoot])

  useEffect(() => {
    if (!near) { setRendered(false); return }
    let active = true
    let render
    async function draw() {
      try {
        const page = await document.getPage(index + 1)
        if (!active) return
        const measure = page.getViewport({ scale: 1 })
        const measured = { width: measure.width, height: measure.height }
        setSize(measured)
        const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(measure.width, measure.height)) })
        const target = canvas.current
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        render = page.render({ canvas: target, viewport, annotationMode: 1 })
        await render.promise
        if (!active) return
        setRendered(true)
        setError('')
        onPageReady(index, measured)
      } catch {
        if (active) setError('Mio could not display page ' + (index + 1) + '.')
      }
    }
    void draw()
    return () => { active = false; render?.cancel() }
  }, [document, index, near, onPageReady])

  function startDrag(event, field, resize) {
    if (event.button !== 0) return
    event.stopPropagation()
    const rect = surface.current.getBoundingClientRect()
    drag.current = { x: event.clientX, y: event.clientY, rect, field, resize, pointer: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
    onSelect(field.id)
  }

  function moveDrag(event) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    onChangeBox(gesture.field.id, (event.clientX - gesture.x) / gesture.rect.width,
      (event.clientY - gesture.y) / gesture.rect.height, gesture.resize, size, gesture.field)
  }

  function handleFieldKey(event, field) {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onRemove(field.id)
      return
    }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!delta) return
    event.preventDefault()
    onChangeBox(field.id, delta[0] * 3 / size.width, delta[1] * 3 / size.height, event.shiftKey, size)
  }

  return <div ref={wrapper} className="mio-sign-scroll-page" data-page={index + 1}>
    <div className="mio-sign-page-label">Page {index + 1}</div>
    <div ref={surface} className={'mio-sign-sheet' + (editing && rendered ? ' is-editing' : '')}
      style={{ maxWidth: size ? Math.max(540, size.width * 1.25) : 765,
        aspectRatio: size ? size.width + ' / ' + size.height : '612 / 792' }}
      onClick={editing && near && rendered ? event => {
        const rect = surface.current.getBoundingClientRect()
        onAdd(index, size, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
      } : undefined}>
      {near && <canvas ref={canvas} aria-label={'PDF page ' + (index + 1)} />}
      {near && !rendered && <div className="mio-sign-page-loading" role={error ? 'alert' : undefined}>{error || 'Loading page…'}</div>}
      {near && rendered && fields.map((field, fieldIndex) => {
        const label = FIELD_TYPES[field.type].label
        const style = { left: percent(field.x), top: percent(field.y), width: percent(field.width), height: percent(field.height) }
        if (!editing) return <div className="mio-sign-overlay" data-field={field.type} style={style} key={fieldIndex}
          title={label}>{field.type === 'signature' && values?.drawing
            ? <DrawnSignaturePreview strokes={values.drawing} /> : values?.[field.type] || label}</div>
        const assigned = signers.findIndex(signer => signer.id === field.signer_id)
        const fieldLabel = signers.length > 1 ? label + ' · ' + (signers[assigned]?.label || 'Unassigned') : label
        const pointerProps = { onPointerMove: moveDrag, onLostPointerCapture: () => { drag.current = null } }
        return <div key={field.id} className="mio-sign-box" data-field={field.type} data-selected={selected === field.id} data-signer={assigned % 4} title={fieldLabel}
          style={style} onClick={event => event.stopPropagation()}>
          <button type="button" className="mio-sign-move" onPointerDown={event => startDrag(event, field, false)}
            {...pointerProps} onFocus={() => onSelect(field.id)} onKeyDown={event => handleFieldKey(event, field)}>{fieldLabel}</button>
          <button type="button" className="mio-sign-resize" tabIndex={-1} aria-label={'Resize ' + label}
            onPointerDown={event => startDrag(event, field, true)} {...pointerProps} />
        </div>
      })}
    </div>
  </div>
}

export default function SignaturePdf(props) {
  // A changed source gets a clean scroll position, measurements and PDF task.
  const [revision, setRevision] = useState(0)
  const [previousSource, setPreviousSource] = useState(props.source)
  if (previousSource !== props.source) {
    setPreviousSource(props.source)
    setRevision(value => value + 1)
  }
  return <SignaturePdfViewer key={revision} {...props} />
}

function SignaturePdfViewer({ source, fields, values, signers = [], onFields, onReady }) {
  const [document, setDocument] = useState(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [sizes, setSizes] = useState({})
  const [jump, setJump] = useState('')
  const [type, setType] = useState('signature')
  const [signerId, setSignerId] = useState(signers[0]?.id || '')
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const scrollRoot = useRef(null)
  const editing = Boolean(onFields)
  const fieldsByPage = useMemo(() => {
    const grouped = new Map()
    for (const field of fields) {
      if (!grouped.has(field.page)) grouped.set(field.page, [])
      grouped.get(field.page).push(field)
    }
    return grouped
  }, [fields])

  useEffect(() => {
    let active = true
    let task
    onReady?.(false)
    async function open() {
      try {
        const input = typeof source === 'string' ? { url: source } : { data: await source.arrayBuffer() }
        if (!active) return
        task = getDocument({ ...input, isEvalSupported: false, stopAtErrors: true })
        task.onPassword = () => {
          if (active) setError('Upload an unlocked PDF.')
          void task.destroy().catch(() => {})
        }
        const pdf = await task.promise
        if (active) setDocument(pdf)
      } catch {
        if (active) setError('Mio could not open this PDF. Use an unlocked PDF.')
      }
    }
    void open()
    return () => { active = false; if (task) void task.destroy().catch(() => {}) }
  }, [source, onReady])

  const pageReady = useCallback((index, size) => {
    setSizes(current => current[index] ? current : { ...current, [index]: size })
    onReady?.(true)
  }, [onReady])

  function onScroll() {
    const root = scrollRoot.current
    if (!root || !root.children.length) return
    const position = root.scrollTop + Math.min(120, root.clientHeight / 3)
    let low = 0, high = root.children.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (root.children[middle].offsetTop <= position) low = middle
      else high = middle - 1
    }
    setPageIndex(low)
  }

  function goToPage(index) {
    const root = scrollRoot.current
    const target = root?.children[clamp(index, 0, document.numPages - 1)]
    if (!target) return
    root.scrollTop = target.offsetTop
    setPageIndex(clamp(index, 0, document.numPages - 1))
    setJump('')
  }

  function jumpToPage() {
    const number = Number(jump)
    if (Number.isInteger(number) && number >= 1 && number <= document.numPages) goToPage(number - 1)
  }

  function addField(index, size, x, y) {
    if (!size || fields.length >= MAX_FIELDS) return
    const spec = FIELD_TYPES[type]
    const width = Math.min(0.95, spec.width / size.width)
    const height = Math.min(0.95, spec.height / size.height)
    const field = { id: crypto.randomUUID(), type, signer_id: signerId, page: index, width, height,
      x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height) }
    onFields([...fields, field])
    setSelected(field.id)
  }

  function changeBox(id, dx, dy, resize, size, original) {
    onFields(fields.map(field => {
      if (field.id !== id) return field
      const base = original || field
      if (resize) return { ...field,
        width: clamp(base.width + dx, Math.min(18 / size.width, 1 - base.x), 1 - base.x),
        height: clamp(base.height + dy, Math.min(11 / size.height, 1 - base.y), 1 - base.y),
      }
      return { ...field, x: clamp(base.x + dx, 0, 1 - base.width), y: clamp(base.y + dy, 0, 1 - base.height) }
    }))
  }

  function remove(id) {
    onFields(fields.filter(field => field.id !== id))
    setSelected(null)
  }

  return <div className="mio-sign-pdf">
    {editing && <div className="mio-sign-tools">
      {signers.length > 1 && <label className="mio-sign-label">Assign fields to
        <select value={signerId} onChange={event => setSignerId(event.target.value)}>
          {signers.map(signer => <option key={signer.id} value={signer.id}>{signer.label}</option>)}
        </select>
      </label>}
      <div className="mio-sign-actions" role="group" aria-label="Field type">
        {Object.entries(FIELD_TYPES).map(([key, spec]) =>
          <button key={key} type="button" aria-pressed={type === key} onClick={() => setType(key)}>{spec.label}</button>)}
      </div>
      <p>Choose a field and click the page to place it. Drag to move or resize. Use arrow keys to move or Shift + arrow keys to resize.</p>
      <div className="mio-sign-actions">
        <button type="button" disabled={!sizes[pageIndex] || fields.length >= MAX_FIELDS} onClick={() => addField(pageIndex, sizes[pageIndex], 0.4, 0.45)}>Add {FIELD_TYPES[type].label.toLowerCase()} to page</button>
        <button type="button" disabled={!fields.some(field => field.id === selected)} onClick={() => remove(selected)}>Remove selected field</button>
      </div>
    </div>}
    {document && <div className="mio-sign-actions mio-sign-pages" aria-label="PDF pages">
      <button type="button" disabled={pageIndex === 0} onClick={() => goToPage(pageIndex - 1)}>Previous page</button>
      <span aria-live="polite">Page {pageIndex + 1} of {document.numPages}</span>
      <button type="button" disabled={pageIndex + 1 >= document.numPages} onClick={() => goToPage(pageIndex + 1)}>Next page</button>
      <label className="mio-sign-jump">Go to page <input aria-label="Go to page" inputMode="numeric" value={jump}
        placeholder={String(pageIndex + 1)} onChange={event => setJump(event.target.value.replace(/\D/g, ''))}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); jumpToPage() } }} /></label>
      <button type="button" disabled={!jump || Number(jump) < 1 || Number(jump) > document.numPages} onClick={jumpToPage}>Go</button>
    </div>}
    {error && <p role="alert" className="mio-sign-error">{error}</p>}
    {!document && !error && <p role="status">Loading PDF…</p>}
    {document && <div ref={scrollRoot} className="mio-sign-scroll" role="region" aria-label="Scrollable PDF pages" tabIndex={0} onScroll={onScroll}>
      {Array.from({ length: document.numPages }, (_, index) => <SignaturePage key={index}
        document={document} index={index} scrollRoot={scrollRoot} fields={fieldsByPage.get(index) || []} values={values}
        signers={signers} editing={editing} selected={selected} onSelect={setSelected} onAdd={addField}
        onChangeBox={changeBox} onRemove={remove} onPageReady={pageReady} />)}
    </div>}
  </div>
}
