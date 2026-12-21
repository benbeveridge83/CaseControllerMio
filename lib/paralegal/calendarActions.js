// Calendar actions against Mio's own calendar (calendar_events in Supabase),
// NOT Microsoft Graph. The user works in Mio's calendar, so create/reschedule
// write the same table the visual calendar already reads (bidirectional by
// construction). The caller supplies a user-scoped Supabase client so RLS applies.

export function createCalendarActions({ db }) {
  if (!db || typeof db.from !== 'function') throw Object.assign(new Error('A Supabase client is required for calendar actions.'), { code: 'CALENDAR_NO_DB' })

  function row(body = {}) {
    const out = {}
    if (body.title !== undefined) out.title = String(body.title).slice(0, 500)
    if (body.start_date !== undefined) out.start_date = body.start_date
    if (body.end_date !== undefined) out.end_date = body.end_date
    if (body.start_time !== undefined) out.start_time = body.start_time
    if (body.end_time !== undefined) out.end_time = body.end_time
    if (body.is_active !== undefined) out.is_active = !!body.is_active
    if (body.matter_id !== undefined) out.matter_id = body.matter_id
    return out
  }

  async function create(body = {}) {
    const r = row(body)
    if (!r.title || !r.start_date) throw Object.assign(new Error('A title and start_date are required.'), { code: 'CALENDAR_INVALID' })
    const { data, error } = await db.from('calendar_events').insert([r]).select('id').single()
    if (error) throw Object.assign(new Error(error.message), { code: 'CALENDAR_CREATE_FAILED', cause: error })
    return data
  }

  async function update(eventId, body = {}) {
    const id = String(eventId || '')
    if (!id) throw Object.assign(new Error('An eventId is required to update.'), { code: 'CALENDAR_INVALID' })
    const { data, error } = await db.from('calendar_events').update(row(body)).eq('id', id).select('id').maybeSingle()
    if (error) throw Object.assign(new Error(error.message), { code: 'CALENDAR_UPDATE_FAILED', cause: error })
    if (!data) throw Object.assign(new Error('Event not found.'), { code: 'CALENDAR_NOT_FOUND', statusCode: 404 })
    return data
  }

  async function list({ startDate = null, endDate = null } = {}) {
    let query = db
      .from('calendar_events')
      .select(`*,
        matters(
          id, name, cause_number, case_status, matter_status,
          clients(first_name, last_name),
          courts(court_name, county)
        ),
        team_members(first_name, last_name)`)
      .order('start_date', { ascending: true })
      .order('start_time', { ascending: true })
    if (startDate) query = query.gte('start_date', startDate)
    if (endDate) query = query.lte('start_date', endDate)
    const { data, error } = await query.range(0, 4999)
    if (error) throw Object.assign(new Error(error.message), { code: 'CALENDAR_LIST_FAILED', cause: error })
    return data || []
  }

  return Object.freeze({ create, update, list })
}
