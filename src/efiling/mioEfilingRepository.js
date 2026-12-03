// E-Filing draft persistence plan. The in-memory repository works immediately and
// is used by unit tests and the mock workflow. The Supabase repository targets the
// public.mio_efiling_drafts table + mio_save_efiling_draft_v1 RPC introduced by
// supabase/migrations/*_efiling_drafts_v1.sql. It is intentionally not called
// until that migration is applied.

import { efilingId } from './mioEfilingModel.js'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

export function createInMemoryEfilingRepository() {
  const drafts = new Map()
  const events = []
  const matterProfiles = new Map()
  const firmDefaults = new Map()
  return {
    mode: 'memory',
    async saveDraft(ownerId, draft, eventType = 'draft_saved') {
      const now = new Date().toISOString()
      const record = { ...clone(draft || {}), id: draft?.id || efilingId('draft'), ownerId, updatedAt: now }
      if (!record.createdAt) record.createdAt = now
      drafts.set(record.id, record)
      await this.recordEvent(ownerId, draft?.matterId || '', record.id, eventType, { draftId: record.id })
      return record
    },
    async getDraft(ownerId, draftId) {
      const record = drafts.get(String(draftId))
      return record && record.ownerId === ownerId ? clone(record) : null
    },
    async listDrafts(ownerId, matterId = '') {
      return [...drafts.values()]
        .filter((record) => record.ownerId === ownerId && (!matterId || record.matterId === matterId))
        .map(clone)
    },
    async recordEvent(ownerId, matterId, draftId, eventType, event = {}) {
      const entry = {
        id: efilingId('event'),
        ownerId,
        matterId: String(matterId || ''),
        draftId: String(draftId || ''),
        eventType: String(eventType || ''),
        event: clone(event || {}),
        recordedAt: new Date().toISOString(),
      }
      events.push(entry)
      return entry
    },
    async listEvents(ownerId, matterId = '') {
      return events
        .filter((entry) => entry.ownerId === ownerId && (!matterId || entry.matterId === matterId))
        .map(clone)
    },
    async getMatterProfile(ownerId, matterId) {
      const record = matterProfiles.get(`${String(ownerId)}::${String(matterId)}`)
      return record ? clone(record) : null
    },
    async saveMatterProfile(ownerId, matterId, profile) {
      const record = { ...clone(profile || {}), ownerId, matterId: String(matterId || ''), updatedAt: new Date().toISOString() }
      matterProfiles.set(`${String(ownerId)}::${String(matterId)}`, record)
      return clone(record)
    },
    async getFirmDefaults(ownerId) {
      const record = firmDefaults.get(String(ownerId))
      return record ? clone(record) : null
    },
    async saveFirmDefaults(ownerId, defaults) {
      const record = { ...clone(defaults || {}), ownerId, updatedAt: new Date().toISOString() }
      firmDefaults.set(String(ownerId), record)
      return clone(record)
    },
  }
}

// Maps an e-filing activity event to a row compatible with the existing
// public.calendar_events timeline so drafts and validations can appear in the
// Matter Timelines view without a second, parallel timeline concept.
export function efilingEventToTimelineRow(event = {}) {
  const today = new Date().toISOString().slice(0, 10)
  const labels = {
    efiling_draft_created: 'E-filing draft created',
    efiling_draft_saved: 'E-filing draft saved',
    efiling_draft_validated: 'E-filing draft validated',
    efiling_ready: 'E-filing marked ready',
  }
  return {
    id: event.id,
    matter_id: event.matterId || '',
    event_category: 'E-Filing',
    event_subcategory: event.eventType || '',
    title: labels[event.eventType] || 'E-filing activity',
    start_date: today,
    start_time: '',
    end_date: today,
    end_time: '',
    description: '',
    is_active: true,
  }
}

export function createSupabaseEfilingRepository(client, options = {}) {
  const rpcName = options.rpcName || 'mio_save_efiling_draft_v1'
  return {
    mode: 'supabase',
    async saveDraft(ownerId, draft, eventType = 'draft_saved') {
      if (!client?.rpc) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.rpc(rpcName, {
        p_owner_id: ownerId,
        p_draft_id: draft?.id || null,
        p_matter_id: draft?.matterId || null,
        p_expected_revision: Number(draft?.revision || 0),
        p_draft: draft || {},
        p_event_type: eventType,
        p_event: { draftId: draft?.id || '' },
      })
      if (error) throw new Error(error.message || 'E-filing draft save failed.')
      return data
    },
    async getDraft(ownerId, draftId) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client
        .from('mio_efiling_drafts')
        .select('*')
        .eq('owner_id', ownerId)
        .eq('id', draftId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data ? { ...(data.draft || {}), id: data.id, revision: data.revision } : null
    },
    async listDrafts(ownerId, matterId = '') {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_drafts').select('*').eq('owner_id', ownerId)
      if (matterId) query = query.eq('matter_id', matterId)
      const { data, error } = await query
      if (error) throw new Error(error.message)
      return (data || []).map((row) => ({ ...(row.draft || {}), id: row.id, revision: row.revision }))
    },
    async recordEvent(ownerId, matterId, draftId, eventType, event = {}) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.from('mio_efiling_events').insert({
        owner_id: ownerId,
        matter_id: matterId,
        draft_id: draftId,
        event_type: eventType,
        event,
      }).select().single()
      if (error) throw new Error(error.message)
      return data
    },
    async listSubmissions(ownerId, matterId = '') {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_submissions').select('id,owner_id,matter_id,environment,envelope_id,filing_id,status,status_details,submitted_at,reviewed_at,updated_at').eq('owner_id',ownerId)
      if (matterId) query = query.eq('matter_id',String(matterId))
      const {data,error} = await query.order('updated_at',{ascending:false}).limit(100)
      if(error) throw new Error(error.message)
      return data || []
    },
    async listSubmissionAudit(ownerId,matterId = '') {
      if(!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_status_audit').select('id,submission_id,matter_id,from_status,to_status,event_type,recorded_at').eq('owner_id',ownerId)
      if(matterId) query=query.eq('matter_id',String(matterId))
      const {data,error}=await query.order('recorded_at',{ascending:false}).limit(100)
      if(error) throw new Error(error.message)
      return data || []
    },
    async listReceipts(ownerId,matterId = '') {
      if(!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_filing_receipts').select('id,submission_id,kind,storage_path,sha256,file_name,received_at').eq('owner_id',ownerId)
      if(matterId) query=query.eq('matter_id',String(matterId))
      const {data,error}=await query.order('received_at',{ascending:false}).limit(100)
      if(error){
        if(error.code === 'PGRST205') return []
        throw new Error(error.message)
      }
      return data || []
    },
    async listServiceResults(ownerId,matterId = '') {
      if(!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_service_results').select('id,submission_id,service_contact_id,outcome,recorded_at').eq('owner_id',ownerId)
      if(matterId) query=query.eq('matter_id',String(matterId))
      const {data,error}=await query.order('recorded_at',{ascending:false}).limit(100)
      if(error){
        if(error.code === 'PGRST205') return []
        throw new Error(error.message)
      }
      return data || []
    },

    async listEvents(ownerId, matterId = '') {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      let query = client.from('mio_efiling_events').select('*').eq('owner_id', ownerId)
      if (matterId) query = query.eq('matter_id', matterId)
      const { data, error } = await query
      if (error) throw new Error(error.message)
      return data || []
    },
    async getMatterProfile(ownerId, matterId) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.from('mio_efiling_matter_profiles').select('profile').eq('owner_id', ownerId).eq('matter_id', String(matterId)).maybeSingle()
      if (error) {
        if (error.code === 'PGRST205') return null
        throw new Error(error.message)
      }
      return data?.profile || null
    },
    async saveMatterProfile(ownerId, matterId, profile) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.from('mio_efiling_matter_profiles')
        .upsert({ owner_id: ownerId, matter_id: String(matterId), profile: profile || {}, updated_at: new Date().toISOString() }, { onConflict: 'owner_id,matter_id' })
        .select('profile').maybeSingle()
      if (error) throw new Error(error.message)
      return data?.profile || null
    },
    async getFirmDefaults(ownerId) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.from('mio_efiling_firm_defaults').select('defaults').eq('owner_id', ownerId).maybeSingle()
      if (error) {
        if (error.code === 'PGRST205') return null
        throw new Error(error.message)
      }
      return data?.defaults || null
    },
    async saveFirmDefaults(ownerId, defaults) {
      if (!client) throw new Error('E-filing Supabase repository requires a Supabase client.')
      const { data, error } = await client.from('mio_efiling_firm_defaults')
        .upsert({ owner_id: ownerId, defaults: defaults || {}, updated_at: new Date().toISOString() }, { onConflict: 'owner_id' })
        .select('defaults').maybeSingle()
      if (error) throw new Error(error.message)
      return data?.defaults || null
    },
  }
}
