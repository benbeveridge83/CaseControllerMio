import test from 'node:test'
import assert from 'node:assert/strict'
import { pdfTextItemsToLines } from '../src/partyScan/pdfText.js'
import { extractDocumentParties, nameKey } from '../src/partyScan/partyScanEngine.js'

test('pdf.js text items retain caption, party list, and signature lines', () => {
  // pdf.js provides fragments, page coordinates, and hasEOL flags, not a page string.
  const rows = [
    ['IN THE INTEREST OF § IN THE DISTRICT COURT', 700],
    ['CHANDLER JORDYN, § 300th JUDICIAL DISTRICT', 680],
    ['A CHILD § BRAZORIA COUNTY, TEXAS', 660],
    ['RESPONDENT’S ORIGINAL ANSWER', 620],
    ['Andrea Tucker, Respondent, files this Original Answer.', 590],
    ['Parties', 550], ['1. The Office of the Attorney General.', 530],
    ['2. Andrea Tucker.', 510], ['UCCJEA', 490],
    ['3. Not all parties to this suit reside in Texas.', 470],
    ['Respectfully submitted,', 450],
    ['Beveridge Law Firm, PLLC', 430], ['Ben Beveridge', 410],
    ['Attorney for Andrea Tucker', 390]
  ]
  const items = rows.flatMap(([str, y], i) => i === 4
    ? [{ str: 'Andrea Tucker,', transform: [1, 0, 0, 1, 0, y] }, { str: 'Respondent, files this Original Answer.', transform: [1, 0, 0, 1, 160, y], hasEOL: true }]
    : [{ str, transform: [1, 0, 0, 1, 0, y], hasEOL: true }])
  const text = pdfTextItemsToLines(items)
  assert.match(text, /Parties\n1\. The Office of the Attorney General\.\n2\. Andrea Tucker\./)
  const people = extractDocumentParties(text)
  assert.deepEqual(people.map((p) => nameKey(p.name)).sort(), ['andrea tucker', 'chandler jordyn', 'the office of the attorney general'])
  assert.equal(people.find((p) => nameKey(p.name) === 'andrea tucker').role, 'Respondent')
  assert.equal(people.find((p) => nameKey(p.name) === 'andrea tucker').attorney?.name, 'Ben Beveridge')
})
