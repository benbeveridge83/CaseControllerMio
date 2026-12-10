  const mioEmailExtraRef = useRef(matterExtraInfoById)
  mioEmailExtraRef.current = matterExtraInfoById
  const mioEmailPeopleRef = useRef(matterPeople)
  mioEmailPeopleRef.current = matterPeople
  function mioEmailPeopleFor(matterId) {
    const matter = matters.find(row => String(row.id) === String(matterId))
    if (!matter) return []
    const client = clients.find(row => String(row.id) === String(matter.client_id)) || matter.clients
    return mioSharedSenderOptions({ matter: { ...matter, clients: client, extra_info: matterExtraFor(matterId) }, parties: litigationMatterPartyRows(matterId), people: matterPeople, attorneys: attorneyDirectory })
  }
  async function mioEmailAddCasePerson(matterId, input) {
    if (!session?.user?.id || mioCloudStateSkipSaveRef.current) throw new Error('Wait for your cloud records to finish loading before adding a shared person.')
    const matter = matters.find(row => String(row.id) === String(matterId))
    const client = clients.find(row => String(row.id) === String(matter?.client_id)) || matter?.clients
    if (!matter || !mioEmailOpenMatter({ ...matter, clients: client })) throw new Error('Choose an open client and matter.')
    const name = String(input.name || '').trim(), email = String(input.email || '').trim().toLowerCase()
    if (!name || name.length > 200 || email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a name and a valid email address, or leave the email blank.')
    const existing = mioEmailPeopleFor(matterId)
    const same = existing.find(p => email && p.email?.toLowerCase() === email)
    if (same) return same.value
    if (existing.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error('This person is already linked to the matter. Select their existing record; update contact details in People or Settings.')
    const id = crypto.randomUUID(), kind = input.kind, role = String(input.role || '').trim().slice(0, 150)
    let reference, nextAll = { ...mioEmailExtraRef.current }, nextPeople = [...mioEmailPeopleRef.current]
    const current = cloneMatterExtraInfo(nextAll[matterId] || matterExtraFor(matterId))
    if (kind === 'opposing' || kind === 'party') {
      const parties = litigationMatterPartyRows(matterId).filter(p => p.name || p.email).map((p,index) => ensureLitigationPartyShape(p,matterId,index))
      parties.push(ensureLitigationPartyShape({ id, name, email, role: role || (kind === 'opposing' ? 'Opposing Party' : 'Party'), source: kind === 'opposing' ? 'opposing' : 'other' },matterId,parties.length))
      nextAll[matterId] = syncOpposingPartiesFromLitigationParties({ ...current, litigation_parties: parties },matterId)
      reference = `party:${id}`
    } else if (kind === 'court') {
      nextAll[matterId] = { ...current, court_people: [...(current.court_people || []), { id, name, email, title: role || 'Court contact', phone: '', address: '', notes: '' }] }
      reference = `court_people:${id}`
    } else {
      nextPeople.push({ id, matter_id: matterId, name, email, role: role || (kind === 'witness' ? 'Witness' : kind === 'attorney' ? 'Attorney' : 'Person'), notes: '', tag_ids: [] })
      reference = `person:${id}`
    }
    await saveMioStateBatchNow([
      { key: 'caseControllerMatterExtraInfo', value: JSON.stringify(nextAll) },
      { key: 'caseControllerPeople', value: JSON.stringify(nextPeople) }
    ], { throwOnError: true })
    mioEmailExtraRef.current = nextAll; mioEmailPeopleRef.current = nextPeople
    setMatterExtraInfoById(nextAll); setMatterPeople(nextPeople)
    return reference
  }
  async function mioEmailSendPayload(path, payload) {
    const reply = /\/(?:reply|replyAll)(?:\?|$)/i.test(path)
    const direct = /\/(?:reply|replyAll|forward)(?:\?|$)/i.test(path)
    if (!payload?.message && !direct) return payload
    const message = payload.message || { body: { contentType: 'HTML', content: payload.comment || '' } }
    const actualSender = String(message.from?.emailAddress?.address || decodeURIComponent(path.match(/\/users\/([^/?]+)/i)?.[1] || '') || serviceGraphAuth?.account?.username || session?.user?.email || '').toLowerCase()
    if (!mioSignatureAccounts.includes(actualSender)) return payload
    const signatures = await mioLoadEmailSignatures(supabase)
    const signature = signatures[actualSender]
    if (!signature?.html) return payload
    const chosen = reply ? { ...signature, auto_new: signature.auto_reply } : signature
    const { comment, ...rest } = payload
    return { ...rest, message: await mioMessageWithSignature(message, chosen) }
  }
