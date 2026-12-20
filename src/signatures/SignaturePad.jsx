import { useRef, useState } from 'react'
import {
  MAX_SIGNATURE_POINTS, MAX_SIGNATURE_STROKES, SIGNATURE_PAD_HEIGHT, SIGNATURE_PAD_WIDTH,
  SIGNATURE_STROKE_WIDTH, signatureDrawingBounds,
} from './signatureDrawing.js'

function Ink({ strokes }) {
  return <g stroke="currentColor" strokeWidth={SIGNATURE_STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round" fill="none">
    {strokes.map((stroke, index) => stroke.length === 2
      ? <circle key={index} cx={stroke[0]} cy={stroke[1]} r={SIGNATURE_STROKE_WIDTH / 2} fill="currentColor" stroke="none" />
      : <polyline key={index} points={stroke.join(' ')} />)}
  </g>
}

export function DrawnSignaturePreview({ strokes }) {
  const { x, y, width, height } = signatureDrawingBounds(strokes)
  return <svg className="mio-sign-drawing-preview" viewBox={`${x} ${y} ${width} ${height}`}
    preserveAspectRatio="xMinYMid meet" role="img" aria-label="Your drawn signature">
    <Ink strokes={strokes} />
  </svg>
}

export default function SignaturePad({ strokes, onChange, disabled }) {
  const currentStroke = useRef(null)
  const [liveStroke, setLiveStroke] = useState(null)
  const totalPoints = strokes.reduce((count, stroke) => count + stroke.length / 2, 0)
  const full = strokes.length >= MAX_SIGNATURE_STROKES || totalPoints >= MAX_SIGNATURE_POINTS

  function point(event, rect) {
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    return [Math.round(x * SIGNATURE_PAD_WIDTH), Math.round(y * SIGNATURE_PAD_HEIGHT)]
  }

  function start(event) {
    if (disabled || full || currentStroke.current || event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const stroke = point(event, rect)
    currentStroke.current = { pointerId: event.pointerId, rect, stroke }
    event.currentTarget.setPointerCapture(event.pointerId)
    setLiveStroke(stroke)
  }

  function sample(event) {
    const active = currentStroke.current
    if (!active || event.pointerId !== active.pointerId || disabled) return
    const events = event.nativeEvent.getCoalescedEvents?.()
    const samples = events?.length ? events : [event]
    for (const position of samples) {
      if (active.stroke.length / 2 + totalPoints >= MAX_SIGNATURE_POINTS) break
      const [x, y] = point(position, active.rect)
      const [lastX, lastY] = active.stroke.slice(-2)
      if (Math.hypot(x - lastX, y - lastY) >= 1.5) active.stroke.push(x, y)
    }
    setLiveStroke([...active.stroke])
  }

  function finish(event) {
    const active = currentStroke.current
    if (!active || event.pointerId !== active.pointerId) return
    if (event.type === 'pointerup') sample(event)
    currentStroke.current = null
    setLiveStroke(null)
    if (!disabled) onChange([...strokes, active.stroke])
  }

  function clear() {
    currentStroke.current = null
    setLiveStroke(null)
    onChange([])
  }

  return <section className="mio-sign-pad-section" aria-label="Draw your signature">
    <div className="mio-sign-heading">
      <h2>Draw your signature</h2>
      <button type="button" disabled={disabled || (!strokes.length && !liveStroke)} onClick={clear}>Clear signature</button>
    </div>
    <p>Sign inside the box using a mouse, finger, or stylus.</p>
    <svg className="mio-sign-pad" viewBox={`0 0 ${SIGNATURE_PAD_WIDTH} ${SIGNATURE_PAD_HEIGHT}`}
      role="img" aria-label="Signature drawing area"
      onPointerDown={start} onPointerMove={sample} onPointerUp={finish}
      onPointerCancel={finish} onLostPointerCapture={finish}>
      <line x1="24" x2="616" y1="154" y2="154" className="mio-sign-pad-guide" />
      <Ink strokes={liveStroke ? [...strokes, liveStroke] : strokes} />
    </svg>
    {full && <p role="status">The pad has reached its drawing limit. Clear your signature to start over.</p>}
  </section>
}
