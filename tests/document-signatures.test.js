import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PDFArray, PDFDocument, decodePDFRawStream, degrees } from 'pdf-lib'
import { createDocumentSignatureHandler } from '../lib/documentSignatures.js'
import { SIGNATURE_BUCKET } from '../src/signatures/model.js'

const owner = { id: randomUUID(), email: 'staff@beveridgelawfirm.com' }
const otherOwner = { id: randomUUID(), email: 'other@beveridgelawfirm.com' }
const matterId = randomUUID()
const drawing = [[80, 140, 130, 65, 165, 138, 220, 94, 258, 118], [125, 105, 205, 109]]

function pageOperators(pdf, index) {
  const contents = pdf.getPage(index).node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents]
  return streams.map(stream => Buffer.from(decodePDFRawStream(stream).decode()).toString()).join('\n')
}

function fixture() {
  const storage = new Map()
  const mail = []
  const notices = []
  const rows = []
  const clients = [{ id: matterId, clients: { first_name: 'Example', last_name: 'Client', email: 'client@example.test' } }]
  const db = {
    from(table) {
      const items = table === 'matters' ? clients : rows
      const where = []
      let patch
      let subset
      function execute() {
        const matches = items.filter(row => where.every(filter => filter(row)))
        if (patch) matches.forEach(row => Object.assign(row, patch))
        return structuredClone(subset ? matches.slice(...subset) : matches)
      }
      return {
        select() { return this },
        eq(key, value) { where.push(row => row[key] === value); return this },
        is(key, value) { where.push(row => (row[key] ?? null) === value); return this },
        gt(key, value) { where.push(row => row[key] > value); return this },
        or() { return this },
        order() { return this },
        range(from, to) { subset = [from, to + 1]; return this },
        async upsert(row) {
          if (!items.some(existing => existing.id === row.id)) {
            items.push({ signers_revision: 0, ...structuredClone(row), delivery_state: 'pending', notification_state: 'pending',
              created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() })
          }
          return { data: null, error: null }
        },
        update(values) { patch = values; return this },
        async maybeSingle() { return { data: execute()[0] || null, error: null } },
        then(resolve) { resolve({ data: execute(), error: null }) },
      }
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, SIGNATURE_BUCKET)
        return {
          async createSignedUploadUrl(path, options) {
            assert.equal(options.upsert, false)
            return { data: { path, token: 'upload-only' } }
          },
          async upload(path, bytes) { storage.set(path, new Blob([bytes])); return { data: {} } },
          async download(path) { return { data: storage.get(path) } },
          async remove(paths) { paths.forEach(path => storage.delete(path)); return { data: [] } },
          async createSignedUrl(path, seconds) {
            assert.ok(storage.has(path))
            return { data: { signedUrl: 'https://storage.example.test/' + path + '?expires=' + seconds } }
          },
        }
      },
    },
  }
  const handler = createDocumentSignatureHandler({
    db, env: { MIO_FEE_AGREEMENT_LINK_SECRET: 'synthetic-test-key' },
    authenticate: async (_db, req) => {
      if (!req.user) throw Object.assign(new Error('Sign in.'), { status: 401 })
      return req.user
    },
    send: async message => {
      mail.push(message)
      if (scenario.sendError) throw scenario.sendError
      await scenario.deliver?.(message)
    },
    notify: async (_db, row, options) => { notices.push({ row, options }); return 'sent' },
  })
  async function call(body, user = owner) {
    let status
    let json
    await handler({ method: 'POST', headers: { 'content-type': 'application/json' }, body, user }, {
      setHeader() {}, status(value) { status = value; return this }, json(value) { json = value },
    })
    return { status, ...json }
  }
  const scenario = { call, mail, rows, storage, notices, sendError: null }
  return scenario
}

async function requestFixture(fixture, extra = {}) {
  const id = randomUUID()
  const pdf = await PDFDocument.create()
  pdf.addPage([612, 792]).drawText('Synthetic signing document')
  const alternatePage = pdf.addPage([612, 792])
  alternatePage.setCropBox(20, 30, 580, 745)
  alternatePage.setRotation(degrees(90))
  const bytes = await pdf.save()
  const upload = await fixture.call({ action: 'upload', id })
  assert.equal(upload.path, owner.id + '/' + id + '/source.pdf')
  fixture.storage.set(upload.path, new Blob([bytes]))
  const fields = ['signature', 'name', 'email', 'date'].map((type, index) => ({
    type, page: index % 2, x: 0.16, y: 0.2 + index * 0.15, width: 0.5, height: 0.05,
  }))
  return { action: 'send', id, matter_id: matterId, recipient_kind: 'client',
    first_name: 'Example', last_name: 'Client', email: 'client@example.test', document_name: 'Example PDF',
    subject: 'Please sign this PDF', message: 'Hello Example,\n\nPlease review and sign.',
    original_sha256: createHash('sha256').update(bytes).digest('hex'), fields, ...extra }
}

function publicLink(mail) {
  const url = new URL(mail.content.split('\n').at(-1))
  return { id: url.searchParams.get('sign-document'), token: url.hash.slice(1) }
}

test('client request sends the reviewed message once and produces a downloadable signed PDF', async () => {
  const scenario = fixture()
  const body = await requestFixture(scenario)
  assert.equal((await scenario.call({ ...body, email: 'wrong@example.test' })).status, 409)
  assert.equal((await scenario.call(body, null)).status, 401)
  const results = await Promise.all([scenario.call(body), scenario.call(body)])
  assert.ok(results.some(result => result.request?.status === 'awaiting_signature'))
  assert.equal(scenario.mail.length, 1)
  assert.equal(scenario.mail[0].subject, body.subject)
  assert.equal(scenario.mail[0].recipient, body.email)
  assert.ok(scenario.mail[0].content.startsWith(body.message))
  assert.equal((await scenario.call(body)).request.status, 'awaiting_signature')
  assert.equal(scenario.mail.length, 1)
  assert.equal((await scenario.call({ action: 'list', matter_id: matterId }, otherOwner)).requests.length, 0)
  assert.equal((await scenario.call({ action: 'list', matter_id: matterId })).requests.length, 1)

  const link = publicLink(scenario.mail[0])
  assert.equal((await scenario.call({ ...link, token: '0'.repeat(64), action: 'load' }, null)).status, 404)
  const loaded = await scenario.call({ ...link, action: 'load' }, null)
  assert.equal(loaded.name, 'Example Client')
  assert.equal(loaded.email, body.email)
  assert.equal(loaded.fields.length, 4)
  assert.match(loaded.consent, /signature I draw/)
  const sign = { ...link, action: 'sign', drawing, date: loaded.date,
    original_sha256: loaded.original_sha256, consent: true }
  assert.equal((await scenario.call({ ...sign, consent: false }, null)).status, 400)
  assert.equal((await scenario.call({ ...sign, drawing: undefined, name: 'Example Client' }, null)).status, 400)
  assert.equal((await scenario.call({ ...sign, drawing: [[100, 100, 100, 100]] }, null)).status, 400)
  assert.equal((await scenario.call({ ...sign, drawing: [[0, 0, 641, 100]] }, null)).status, 400)
  assert.equal((await scenario.call({ ...sign, drawing: [Array(3602).fill(0)] }, null)).status, 400)
  assert.equal((await scenario.call({ ...sign, date: '01/01/2001' }, null)).status, 409)
  const signed = await Promise.all([scenario.call(sign, null), scenario.call(sign, null)])
  assert.equal(signed[0].download_url, signed[1].download_url)
  assert.equal(scenario.notices.length, 1)
  assert.equal(scenario.notices[0].options.document, true)
  assert.equal(scenario.storage.size, 2)
  const row = scenario.rows[0]
  const actual = new Uint8Array(await scenario.storage.get(row.signed_file).arrayBuffer())
  const signedPdf = await PDFDocument.load(actual)
  assert.equal(signedPdf.getPageCount(), 3)
  assert.match(pageOperators(signedPdf, 0), /1 J\n(?:.*\n)*?[^\n]+ l\nS/)
  assert.equal(row.signed_sha256, createHash('sha256').update(actual).digest('hex'))
  assert.deepEqual(row.evidence.drawing, drawing)
  assert.equal(row.evidence.typed_name, undefined)
  assert.equal((await scenario.call({ action: 'download', id: link.id }, otherOwner)).status, 404)
  assert.equal((await scenario.call({ action: 'download', id: link.id })).download_url, signed[0].download_url)
})

test('a non-client can sign without a matter and a voided link cannot be used', async () => {
  const scenario = fixture()
  const body = await requestFixture(scenario, { recipient_kind: 'non_client', matter_id: null,
    first_name: 'Other', last_name: 'Signer', email: 'signer@example.test' })
  scenario.sendError = new Error('Synthetic network timeout')
  const first = await scenario.call(body)
  assert.equal(first.request.delivery_state, 'unconfirmed')
  assert.equal((await scenario.call({ action: 'retry', id: body.id })).status, 409)
  scenario.sendError = null
  assert.equal((await scenario.call({ action: 'retry', id: body.id, verified: true })).request.status, 'awaiting_signature')
  assert.equal((await scenario.call({ action: 'void', id: body.id })).ok, true)
  const link = publicLink(scenario.mail[1])
  assert.equal((await scenario.call({ ...link, action: 'load' }, null)).status, 404)
})

async function groupFixture(scenario) {
  const draft = await requestFixture(scenario)
  const alice = { id: randomUUID(), recipient_kind: 'client', first_name: 'Example', last_name: 'Client', email: 'client@example.test' }
  const bob = { id: randomUUID(), recipient_kind: 'party', name: 'Listed Party', email: 'party@example.test' }
  const fields = draft.fields.map((field, index) => ({ ...field, signer_id: index % 2 ? bob.id : alice.id }))
  fields.push({ ...fields[0], signer_id: bob.id, page: 1, y: 0.45 })
  return { ...draft, signers: [alice, bob], fields, subject: 'Please sign' }
}

function groupLink(mail) {
  const url = new URL(mail.content.split('\n').at(-1))
  return { ...publicLink(mail), signer_id: url.searchParams.get('signer') }
}

const submission = (link, loaded) => ({
  ...link, action: 'sign', drawing, date: loaded.date, original_sha256: loaded.original_sha256, consent: true,
})

test('all invitations are sent together and out-of-order signatures produce one PDF', async () => {
  const scenario = fixture()
  const body = await groupFixture(scenario)
  assert.equal((await scenario.call({ ...body, fields: body.fields.slice(0, -1) })).status, 400)
  let release
  const pending = new Promise(resolve => { release = resolve })
  scenario.deliver = () => {
    if (scenario.mail.length === 2) release()
    return pending
  }
  const sent = await Promise.race([
    scenario.call(body),
    new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(new Error('Both invitations must begin before either completes.')), 2000)
      timeout.unref()
    }),
  ])
  assert.equal(sent.request.signers.filter(item => item.sent_at).length, 2)
  assert.deepEqual(scenario.mail.map(email => email.subject), ['Please sign', 'Please sign'])
  assert.equal((await scenario.call({ action: 'download', id: body.id })).status, 409)
  const links = scenario.mail.map(groupLink)
  const requestFor = recipient => links.find(link => link.signer_id === body.signers[recipient].id)
  const firstLink = requestFor(0)
  const lastLink = requestFor(1)
  assert.equal((await scenario.call({ ...firstLink, signer_id: lastLink.signer_id, action: 'load' }, null)).status, 404)
  const lastLoaded = await scenario.call({ ...lastLink, action: 'load' }, null)
  assert.equal(lastLoaded.name, 'Listed Party')
  assert.ok(lastLoaded.fields.every(field => field.signer_id === lastLink.signer_id))
  assert.equal(lastLoaded.signers, undefined)
  const partial = await scenario.call(submission(lastLink, lastLoaded), null)
  assert.equal(partial.status, 'signature_received')
  assert.equal(partial.download_url, undefined)
  assert.equal(scenario.notices.length, 0)
  assert.equal((await scenario.call({ action: 'download', id: body.id }, null)).status, 401)
  const copy = await scenario.call({ action: 'download', id: body.id })
  assert.equal(copy.status, 'partially_signed')
  const copyPath = new URL(copy.download_url).pathname.slice(1)
  const partialPdf = await PDFDocument.load(await scenario.storage.get(copyPath).arrayBuffer())
  assert.equal(partialPdf.getPageCount(), 2)
  assert.doesNotMatch(pageOperators(partialPdf, 0), /1 J/)
  assert.match(pageOperators(partialPdf, 1), /1 J/)
  assert.equal(scenario.rows[0].signed_file, undefined)
  assert.equal(scenario.notices.length, 0)
  assert.equal((await scenario.call({ action: 'list', matter_id: matterId })).requests[0].status, 'awaiting_signature')
  const firstLoaded = await scenario.call({ ...firstLink, action: 'load' }, null)
  const sign = submission(firstLink, firstLoaded)
  const finals = await Promise.all([scenario.call(sign, null), scenario.call(sign, null)])
  assert.equal(finals[0].status, 'signed')
  assert.equal(finals[0].download_url, finals[1].download_url)
  assert.equal((await scenario.call({ ...lastLink, action: 'load' }, null)).download_url, finals[0].download_url)
  assert.equal(scenario.notices.length, 1)
  assert.equal(scenario.storage.size, 3)
  assert.equal(scenario.rows[0].evidence.signers.length, 2)
  const storedPdf = await scenario.storage.get(scenario.rows[0].signed_file).arrayBuffer()
  const signedPdf = await PDFDocument.load(storedPdf)
  assert.equal(signedPdf.getPageCount(), 4)
  assert.match(pageOperators(signedPdf, 0), /1 J/)
  assert.match(pageOperators(signedPdf, 1), /1 J/)
  const list = await scenario.call({ action: 'list', matter_id: matterId })
  assert.equal(list.requests.length, 1)
  assert.equal(list.requests[0].status, 'signed')
  assert.ok(list.requests[0].signers.every(signer => signer.signed_at && !signer.evidence))
})

test('a failed signer invitation can be retried independently and void disables all links', async () => {
  const scenario = fixture()
  const body = await groupFixture(scenario)
  scenario.deliver = async message => {
    if (message.recipient === 'party@example.test') throw new Error('Synthetic email timeout')
  }
  const sent = await scenario.call(body)
  assert.equal(sent.request.signers[0].delivery_state, 'sent')
  assert.equal(sent.request.signers[1].delivery_state, 'unconfirmed')
  assert.equal((await scenario.call({ action: 'retry', id: body.id, signer_id: body.signers[1].id })).status, 409)
  scenario.deliver = undefined
  const retry = await scenario.call({ action: 'retry', id: body.id, signer_id: body.signers[1].id, verified: true })
  assert.equal(retry.request.signers[1].delivery_state, 'sent')
  assert.equal(scenario.mail.filter(message => message.recipient === 'client@example.test').length, 1)
  assert.equal((await scenario.call({ action: 'void', id: body.id })).ok, true)
  for (const mail of scenario.mail) {
    assert.equal((await scenario.call({ ...groupLink(mail), action: 'load' }, null)).status, 404)
  }
})

test('a partly signed request can finish with a previously recorded typed signature and a new drawing', async () => {
  const scenario = fixture()
  const body = await groupFixture(scenario)
  assert.equal((await scenario.call(body)).status, 200)
  const row = scenario.rows[0]
  const previous = row.signers[0]
  previous.signed_at = new Date().toISOString()
  previous.evidence = { id: row.id, signer_id: previous.id, signed_at: previous.signed_at, recipient_email: previous.recipient_email,
    typed_name: previous.recipient_name, original_sha256: row.original_sha256,
    consent: 'I agree to use electronic records and signatures. I intend my typed name to be my signature.' }
  const copy = await scenario.call({ action: 'download', id: body.id })
  assert.equal(copy.status, 'partially_signed')
  const copyPdf = await PDFDocument.load(await scenario.storage.get(new URL(copy.download_url).pathname.slice(1)).arrayBuffer())
  assert.equal(copyPdf.getPageCount(), 2)
  const link = groupLink(scenario.mail[1])
  const loaded = await scenario.call({ ...link, action: 'load' }, null)
  assert.equal((await scenario.call(submission(link, loaded), null)).status, 'signed')
  assert.equal(row.evidence.signers[0].typed_name, previous.recipient_name)
  assert.deepEqual(row.evidence.signers[1].drawing, drawing)
  const signedPdf = await PDFDocument.load(await scenario.storage.get(row.signed_file).arrayBuffer())
  assert.match(pageOperators(signedPdf, 1), /1 J/)
})
