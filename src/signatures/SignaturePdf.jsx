import { DrawnSignaturePreview } from './SignaturePad.jsx'
import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { FIELD_TYPES, MAX_FIELDS } from './model.js'

GlobalWorkerOptions.workerSrc = pdfWorker
const clamp = (number, low, high) => Math.min(high, Math.max(low, number))
const percent = number => number * 100 + '%'

export default function SignaturePdf({ source, fields, values, signers = [], onFields, onReady }) {
  const [document, setDocument] = useState(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [size, setSize] = useState(null)
  const [type, setType] = useState('signature')
  const [signerId, setSignerId] = useState(signers[0]?.id || '')
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const canvas = useRef(null)
  const surface = useRef(null)
  const drag = useRef(null)
  const editing = Boolean(onFields)

  useEffect(() => {
    let active = true
    let task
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
  }, [source])

  useEffect(() => {
    if (!document) return
    let active = true
    let render
    async function draw() {
      try {
        const page = await document.getPage(pageIndex + 1)
        if (!active) return
        const measure = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(measure.width, measure.height)) })
        const target = canvas.current
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        render = page.render({ canvas: target, viewport, annotationMode: 1 })
        await render.promise
        if (!active) return
        setSize({ width: measure.width, height: measure.height })
        setError('')
        onReady?.(true)
      } catch {
        if (active) setError('Mio could not display this page.')
      }
    }
    void draw()
    return () => { active = false; render?.cancel() }
  }, [document, pageIndex, onReady])

  function goToPage(index) {
    setSize(null)
    setError('')
    onReady?.(false)
    setPageIndex(index)
  }

  function addField(x, y) {
    if (!size || fields.length >= MAX_FIELDS) return
    const spec = FIELD_TYPES[type]
    const width = Math.min(0.95, spec.width / size.width)
    const height = Math.min(0.95, spec.height / size.height)
    const field = { id: crypto.randomUUID(), type, signer_id: signerId, page: pageIndex, width, height,
      x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height) }
    onFields([...fields, field])
    setSelected(field.id)
  }

  function changeBox(id, dx, dy, resize, original) {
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

  function startDrag(event, field, resize) {
    if (event.button !== 0) return
    event.stopPropagation()
    const rect = surface.current.getBoundingClientRect()
    drag.current = { x: event.clientX, y: event.clientY, rect, field, resize, pointer: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelected(field.id)
  }

  function moveDrag(event) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    changeBox(gesture.field.id, (event.clientX - gesture.x) / gesture.rect.width,
      (event.clientY - gesture.y) / gesture.rect.height, gesture.resize, gesture.field)
  }

  function remove(id) {
    onFields(fields.filter(field => field.id !== id))
    setSelected(null)
  }

  function handleFieldKey(event, field) {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      remove(field.id)
      return
    }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!delta) return
    event.preventDefault()
    changeBox(field.id, delta[0] * 3 / size.width, delta[1] * 3 / size.height, event.shiftKey)
  }

  const currentFields = fields.filter(field => field.page === pageIndex)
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
        <button type="button" disabled={!size || fields.length >= MAX_FIELDS} onClick={() => addField(0.4, 0.45)}>Add {FIELD_TYPES[type].label.toLowerCase()} to page</button>
        <button type="button" disabled={!currentFields.some(field => field.id === selected)} onClick={() => remove(selected)}>Remove selected field</button>
      </div>
    </div>}
    {document && <div className="mio-sign-actions mio-sign-pages" aria-label="PDF pages">
      <button type="button" disabled={pageIndex === 0} onClick={() => goToPage(pageIndex - 1)}>Previous page</button>
      <span aria-live="polite">Page {pageIndex + 1} of {document.numPages}</span>
      <button type="button" disabled={pageIndex + 1 >= document.numPages} onClick={() => goToPage(pageIndex + 1)}>Next page</button>
    </div>}
    {error && <p role="alert" className="mio-sign-error">{error}</p>}
    {!size && !error && <p role="status">Loading PDF page…</p>}
    <div ref={surface} className={'mio-sign-sheet' + (editing ? ' is-editing' : '')}
      style={{ visibility: size ? 'visible' : 'hidden', maxWidth: size ? Math.max(540, size.width * 1.25) : undefined }}
      onClick={editing ? event => {
        const rect = surface.current.getBoundingClientRect()
        addField((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
      } : undefined}>
      <canvas ref={canvas} aria-label={'PDF page ' + (pageIndex + 1)} />
      {size && currentFields.map((field, index) => {
        const label = FIELD_TYPES[field.type].label
        const style = { left: percent(field.x), top: percent(field.y), width: percent(field.width), height: percent(field.height) }
        if (!editing) return <div className="mio-sign-overlay" data-field={field.type} style={style} key={index}
          title={label}>{field.type === 'signature' && values.drawing
            ? <DrawnSignaturePreview strokes={values.drawing} /> : values[field.type] || label}</div>
        const assigned = signers.findIndex(signer => signer.id === field.signer_id)
        const fieldLabel = signers.length > 1 ? label + ' · ' + (signers[assigned]?.label || 'Unassigned') : label
        const pointerProps = { onPointerMove: moveDrag, onLostPointerCapture: () => { drag.current = null } }
        return <div key={field.id} className="mio-sign-box" data-field={field.type} data-selected={selected === field.id} data-signer={assigned % 4} title={fieldLabel}
          style={style} onClick={event => event.stopPropagation()}>
          <button type="button" className="mio-sign-move" onPointerDown={event => startDrag(event, field, false)}
            {...pointerProps} onFocus={() => setSelected(field.id)} onKeyDown={event => handleFieldKey(event, field)}>{fieldLabel}</button>
          <button type="button" className="mio-sign-resize" tabIndex={-1} aria-label={'Resize ' + label}
            onPointerDown={event => startDrag(event, field, true)} {...pointerProps} />
        </div>
      })}
    </div>
  </div>
}
