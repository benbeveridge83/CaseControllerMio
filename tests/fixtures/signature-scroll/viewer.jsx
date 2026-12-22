import { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { PDFDocument, degrees } from 'pdf-lib'
import SignaturePdf from '../../../src/signatures/SignaturePdf.jsx'
import { DEFAULT_SIGNATURE_SUBJECT } from '../../../src/signatures/model.js'
import '../../../src/signatures/signatures.css'

function Test() {
  const [file, setFile] = useState(null)
  const [fields, setFields] = useState([])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    async function generate() {
      const pdf = await PDFDocument.create()
      for (let index = 0; index < 400; index++) {
        const page = pdf.addPage([612, 792])
        if (index === 398) page.setRotation(degrees(90))
        page.drawText('Synthetic page ' + (index + 1), { x: 80, y: 700 })
      }
      setFile(new File([await pdf.save()], 'synthetic.pdf', { type: 'application/pdf' }))
    }
    generate()
  }, [])
  return <main className="mio-sign">
    <output id="subject">{DEFAULT_SIGNATURE_SUBJECT}</output>
    <output id="fields">{JSON.stringify(fields)}</output>
    <output id="ready">{String(ready)}</output>
    {file && <SignaturePdf source={file} fields={fields} onFields={setFields}
      signers={[{ id: 'one', label: 'Test signer' }]} onReady={setReady} />}
  </main>
}
createRoot(document.getElementById('root')).render(<Test />)
