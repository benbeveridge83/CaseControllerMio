const table = 'mio_email_reply_drafts'
export function replyRepository(db) {
  function fail(error) { if (error) throw Object.assign(new Error('Could not update the Outlook reply record.'), { statusCode: 503, cause: error }) }
  return {
    async get(id, userId) {
      const { data, error } = await db.from(table).select('*').eq('id', id).eq('user_id', userId).maybeSingle(); fail(error)
      if (!data) throw Object.assign(new Error('Reply draft not found for your account.'), { statusCode: 404 })
      return data
    },
    async reserve(row) {
      const { data, error } = await db.from(table).insert(row).select('*').single()
      if (error?.code === '23505') return { row: await this.get(row.id, row.user_id), created: false }
      fail(error); return { row: data, created: true }
    },
    async change(id, userId, patch, fromState) {
      let query = db.from(table).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId)
      if (fromState) query = query.eq('state', fromState)
      const { data, error } = await query.select('*').maybeSingle(); fail(error)
      if (!data) throw Object.assign(new Error('This reply changed in another request. Refresh its status before continuing.'), { statusCode: 409 })
      return data
    },
  }
}
