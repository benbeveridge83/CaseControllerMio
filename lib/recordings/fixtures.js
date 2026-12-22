// Synthetic fixtures for the recordings pipeline. These exercise the exact
// scenarios the spec calls out — no caller ID, multiple matters per client,
// shared phone, ambiguous surname, cause-number match, metadata/transcript
// disagreement, and personal/non-case recordings — without any real data or
// credentials. Provider adapters read from here in safe-testing mode.

// A synthetic matter directory shaped like the rows the prediction engine reads
// from Mio (matters + clients + litigation parties). `phones` are the numbers
// associated with each matter; `parties` are the people (with phones) who appear.
export const SYNTHETIC_DIRECTORY = Object.freeze([
  {
    matterId: 'm-alpha',
    name: 'Family Law - 24-FL-1001',
    causeNumber: '24-FL-1001',
    matterType: 'Family Law',
    client: { name: 'Alice Hernandez', phone: '+1 (512) 555-0101' },
    opposingParty: 'Robert Hernandez',
    opposingCounsel: 'Dana Whitfield',
    phones: ['+15125550101', '+15125550198'],
    parties: [
      { name: 'Alice Hernandez', role: 'Petitioner', phone: '+15125550101' },
      { name: 'Robert Hernandez', role: 'Respondent', phone: '+15125550102' },
    ],
  },
  {
    matterId: 'm-beta',
    name: 'Probate - 24-PR-2202',
    causeNumber: '24-PR-2202',
    matterType: 'Probate',
    client: { name: 'Alice Hernandez', phone: '+1 (512) 555-0101' },
    opposingParty: 'Estate of Marta Hernandez',
    opposingCounsel: 'Priya Nair',
    phones: ['+15125550101', '+15125550200'],
    parties: [
      { name: 'Alice Hernandez', role: 'Applicant', phone: '+15125550101' },
    ],
  },
  {
    matterId: 'm-gamma',
    name: 'Personal Injury - 24-PI-3303',
    causeNumber: '24-PI-3303',
    matterType: 'Personal Injury',
    client: { name: 'Carlos Mendez', phone: '+1 (713) 555-0140' },
    opposingParty: 'Atlas Freight LLC',
    opposingCounsel: 'Jordan Bell',
    phones: ['+17135550140', '+17135550150'],
    parties: [
      { name: 'Carlos Mendez', role: 'Plaintiff', phone: '+17135550140' },
      { name: 'Atlas Freight LLC', role: 'Defendant', phone: '+17135550150' },
    ],
  },
  {
    matterId: 'm-delta',
    name: 'Child Support - 24-FL-4404',
    causeNumber: '24-FL-4404',
    matterType: 'Family Law',
    client: { name: 'Brenda Ortiz', phone: '+1 (210) 555-0171' },
    opposingParty: 'Miguel Ortiz',
    opposingCounsel: 'Dana Whitfield', // shared counsel with m-alpha → shared phone
    phones: ['+12105550171', '+12105550172'],
    parties: [
      { name: 'Brenda Ortiz', role: 'Petitioner', phone: '+12105550171' },
      { name: 'Miguel Ortiz', role: 'Respondent', phone: '+12105550172' },
    ],
  },
])

// A synthetic directory of contacts (union of clients + litigation parties +
// staff) used by the inbox's participant picker and the prediction engine's
// name/phone lookups.
export const SYNTHETIC_CONTACTS = Object.freeze([
  { contactId: 'c-alice', name: 'Alice Hernandez', phones: ['+15125550101'], kind: 'client' },
  { contactId: 'c-robert', name: 'Robert Hernandez', phones: ['+15125550102'], kind: 'party' },
  { contactId: 'c-carlos', name: 'Carlos Mendez', phones: ['+17135550140'], kind: 'client' },
  { contactId: 'c-brenda', name: 'Brenda Ortiz', phones: ['+12105550171'], kind: 'client' },
  { contactId: 'c-miguel', name: 'Miguel Ortiz', phones: ['+12105550172'], kind: 'party' },
  { contactId: 'c-dana', name: 'Dana Whitfield', phones: ['+15125550198'], kind: 'attorney' },
  { contactId: 'c-priya', name: 'Priya Nair', phones: ['+15125550200'], kind: 'attorney' },
  { contactId: 'c-jordan', name: 'Jordan Bell', phones: ['+17135550150'], kind: 'attorney' },
])


// Sangoma IVR routing → practice department. Press 1 → Personal Injury forwards
// to 832-221-1998; Press 2 → Family Law preserves the existing line. This map is
// the single source of truth that keeps PI vs Family Law traffic distinguishable.
export const SANGOMA_ROUTING = Object.freeze({
  '8322211998': 'personal_injury',
  '15125550199': 'family_law',
})

// Raw provider payloads. Each represents a distinct scenario; adapters return
// these (or a filtered page) and the pipeline normalizes them.
export const SYNTHETIC_PLAUD_RECORDINGS = Object.freeze([
  {
    id: 'plaud-0001',
    name: 'Client intake — Hernandez',
    recordedAt: '2026-12-18T16:10:00.000Z',
    durationSec: 312,
    type: 'in_person',
    summary: 'Intake discussion about the divorce filing and temporary orders.',
    transcript: [
      { startSec: 0, endSec: 8, speaker: 'Attorney', text: 'So this is about the divorce matter, cause number 24-FL-1001.' },
      { startSec: 9, endSec: 20, speaker: 'Client', text: 'Yes, and we also need to update the probate case for my mother.' },
      { startSec: 21, endSec: 34, speaker: 'Attorney', text: 'Understood — 24-FL-1001 and 24-PR-2202. Let me pull both.' },
    ],
    phones: [], // PLAUD does not publish a caller number — leave Unknown.
  },
  {
    id: 'plaud-0002',
    name: 'Meeting notes',
    recordedAt: '2026-12-19T09:05:00.000Z',
    durationSec: 180,
    type: 'in_person',
    summary: 'Meeting with opposing counsel Dana Whitfield.',
    transcript: [
      { startSec: 0, endSec: 11, speaker: 'Attorney', text: 'Talking with Dana Whitfield about the Ortiz case, 24-FL-4404.' },
    ],
    phones: [],
  },
  {
    id: 'plaud-0003',
    name: 'Personal note',
    recordedAt: '2026-12-20T12:00:00.000Z',
    durationSec: 45,
    type: 'in_person',
    summary: 'Grocery list for the weekend.',
    transcript: [{ startSec: 0, endSec: 6, speaker: null, text: 'Milk, eggs, and bread.' }],
    phones: [],
  },
])

export const SYNTHETIC_SANGOMA_RECORDINGS = Object.freeze([
  {
    uniqueid: 'sangoma-cdr-0001',
    linkedid: 'sangoma-link-0001',
    calldate: '2026-12-18T17:22:00.000Z',
    src: '15125550101', // caller ID — evidence, not proof
    dst: '15125550199',
    clid: '"ALICE HERNANDEZ" <15125550101>',
    did: '15125550199',
    duration: 180,
    billsec: 164,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-cdr-0001.wav',
    direction: 'inbound',
    transcript: [
      { startSec: 0, endSec: 12, speaker: 'A', text: 'Hi, this is Alice, I am calling about my family law matter.' },
      { startSec: 13, endSec: 30, speaker: 'B', text: 'This is about 24-FL-1001, correct? And there is also the probate matter.' },
    ],
  },
  {
    uniqueid: 'sangoma-cdr-0002',
    linkedid: 'sangoma-link-0002',
    calldate: '2026-12-18T18:01:00.000Z',
    src: '0000000000', // no useful caller ID
    dst: '15125550199',
    clid: '"" <0000000000>',
    did: '15125550199',
    duration: 96,
    billsec: 70,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-cdr-0002.wav',
    direction: 'inbound',
    transcript: [
      { startSec: 0, endSec: 9, speaker: 'A', text: 'Hello, is this the law office? I am calling about cause number 24-PI-3303.' },
    ],
  },
  {
    uniqueid: 'sangoma-cdr-0003',
    linkedid: 'sangoma-link-0003',
    calldate: '2026-12-19T10:15:00.000Z',
    src: '12105550172', // matches opposing party of m-delta only
    dst: '15125550199',
    clid: '"MIGUEL ORTIZ" <12105550172>',
    did: '15125550199',
    duration: 210,
    billsec: 201,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-cdr-0003.wav',
    direction: 'inbound',
    transcript: [
      { startSec: 0, endSec: 15, speaker: 'A', text: 'This is Miguel. I got your letter about child support.' },
    ],
  },
  // Personal Injury (routed via 832-221-1998)
  {
    uniqueid: 'sangoma-pi-0001',
    linkedid: 'sangoma-pi-link-0001',
    calldate: '2026-12-20T14:05:00.000Z',
    src: '12815550123', // potential new client
    dst: '8322211998',
    clid: '"DANA REYES" <12815550123>',
    did: '8322211998',
    duration: 240,
    billsec: 226,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-pi-0001.wav',
    direction: 'inbound',
    channel: 'call',
    transcript: [
      { startSec: 0, endSec: 10, speaker: 'A', text: 'Hi, I was in a car accident on I-10 and I am calling about a personal injury case.' },
      { startSec: 11, endSec: 22, speaker: 'B', text: 'Yes, we handle personal injury. Can I get your name and the date of the accident?' },
    ],
  },
  {
    uniqueid: 'sangoma-pi-0002',
    linkedid: 'sangoma-pi-link-0002',
    calldate: '2026-12-20T15:20:00.000Z',
    src: '18325550177',
    dst: '8322211998',
    clid: '"OUTSIDE CALLER" <18325550177>',
    did: '8322211998',
    duration: 18,
    billsec: 0,
    disposition: 'NO ANSWER',
    recordingfile: '',
    direction: 'inbound',
    channel: 'call',
    transcript: [],
  },
  {
    uniqueid: 'sangoma-pi-0003',
    linkedid: 'sangoma-pi-link-0003',
    calldate: '2026-12-21T09:45:00.000Z',
    src: '18325550177',
    dst: '8322211998',
    clid: '"OUTSIDE CALLER" <18325550177>',
    did: '8322211998',
    duration: 36,
    billsec: 0,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-pi-0003.wav',
    direction: 'inbound',
    channel: 'voicemail',
    transcript: [
      { startSec: 0, endSec: 12, speaker: 'A', text: 'Hi, this is returning your call about my truck accident. Please call me back at 832-555-0177.' },
    ],
  },
  {
    uniqueid: 'sangoma-pi-0004',
    linkedid: 'sangoma-pi-link-0004',
    calldate: '2026-12-21T16:10:00.000Z',
    src: '17135550130',
    dst: '8322211998',
    clid: '"UNKNOWN" <17135550130>',
    did: '8322211998',
    duration: 22,
    billsec: 0,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-pi-0004.wav',
    direction: 'inbound',
    channel: 'voicemail',
    transcript: [
      { startSec: 0, endSec: 9, speaker: 'A', text: 'I was rear-ended last week and need a lawyer. Call me back, please.' },
    ],
  },
  {
    uniqueid: 'sangoma-pi-0005',
    linkedid: 'sangoma-pi-link-0005',
    calldate: '2026-12-21T11:30:00.000Z',
    src: '8322211998', // firm line (outbound)
    dst: '12815550123',
    clid: '"BEVERIDGE LAW" <8322211998>',
    did: '8322211998',
    duration: 300,
    billsec: 288,
    disposition: 'ANSWERED',
    recordingfile: 'sangoma-pi-0005.wav',
    direction: 'outbound',
    channel: 'call',
    transcript: [
      { startSec: 0, endSec: 12, speaker: 'B', text: 'Hi Dana, this is the law office following up on your accident intake. Do you have a moment?' },
      { startSec: 13, endSec: 25, speaker: 'A', text: 'Yes, thanks for calling back. I have the other driver insurance details ready.' },
    ],
  },
])

export function syntheticPlaudRecordings() {
  return SYNTHETIC_PLAUD_RECORDINGS.map((r) => ({ ...r }))
}

export function syntheticSangomaRecordings() {
  return SYNTHETIC_SANGOMA_RECORDINGS.map((r) => ({ ...r }))
}
