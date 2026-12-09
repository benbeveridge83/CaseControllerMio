  function mioEmailBillingDefaults(matterId) {
    return { rate: rateForBilling(currentBillingUserId(), matterId) }
  }
  async function mioApproveEmailBilling(context) {
    if (!session?.user?.id || !currentBillingUserId()) throw new Error('Sign in with a billing professional before approving time.')
    const matter = matters.find(item => String(item.id) === String(context.matter_id))
    const client = clients.find(item => String(item.id) === String(matter?.client_id))
    if (!matter || !mioEmailOpenMatter({ ...matter, clients: client || matter.clients })) throw new Error('Choose a current open matter and client.')
    const rate = Number(context.rate), hours = Number(context.billing_time)
    if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(hours) || hours <= 0 || !context.description?.trim()) throw new Error('Check the billing time, rate and description.')
    const entry = { ...context, client_id: billingMatterClientId(context.matter_id), client_name: billingMatterClientName(context.matter_id), cause_number: billingMatterCauseNumber(context.matter_id), user_id: currentBillingUserId(), matter_status: billingMatterStatus(context.matter_id), matter_step: 'Email review', amount: Number((rate * hours).toFixed(2)), do_not_bill: false, non_billable: false, created_at: new Date().toISOString() }
    const row = billingEntryToRelationalRow(entry)
    if (!row) throw new Error('Billing storage is unavailable.')
    const { error } = await supabase.from('mio_billing_entries').upsert(row, { onConflict: 'user_id,id', ignoreDuplicates: true })
    if (error) throw new Error('Could not save this billing entry. It remains pending for retry.')
    const { data: saved, error: verifyError } = await supabase.from('mio_billing_entries').select('*').eq('user_id', session.user.id).eq('id', String(entry.id)).maybeSingle()
    if (verifyError || !saved) throw new Error('Could not confirm this billing entry. Retry to check the same entry without duplicating it.')
    const confirmed = billingEntryFromRelationalRow(saved)
    setBillingEntries(current => mergeBillingEntriesForState([confirmed], current))
    billingEntriesRef.current = mergeBillingEntriesForState([confirmed], billingEntriesRef.current)
    return confirmed
  }
