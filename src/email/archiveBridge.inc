  const mioEmailDocumentsRef = useRef(documents)
  mioEmailDocumentsRef.current = documents
  const mioEmailArchiveService = mioCreateEmailArchiveService({
    db: supabase, userId: session?.user?.id,
    graph: (path, options = {}) => graphFetch(path, { ...options, allowInteractive: true }),
    readGraphFile: async path => {
      if (!/^\/drives\/[^/]+\/items\/[^/]+\/content$/.test(path)) throw new Error('Invalid archive file path.')
      const token = await getMicrosoftGraphToken({ allowInteractive: true })
      const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error(`Could not verify OneDrive PDF (${response.status}).`)
      return response.arrayBuffer()
    },
    fontBytes: async () => {
      const response = await fetch('/fonts/LiberationSans-Regular.ttf')
      if (!response.ok) throw new Error('Could not load the PDF font. Retry the save.')
      return response.arrayBuffer()
    },
    registerDocument: async record => {
      const p = record.payload
      const documentRow = { id: record.id, name: p.subject, file_name: p.fileName, file_type: 'application/pdf', matter_id: record.matter_id, status: 'Saved', date: p.date?.slice(0,10), upload_date: p.savedAt, description: `Email: ${p.from.address}; ${p.chainSubject}`, storage_bucket: 'mio-email-archives', storage_path: p.storagePath, source_email_archive_id: record.id, source_email_thread: p.threadKey, source_email_participants: [p.from,...p.to,...p.cc], onedrive_url: p.oneDriveUrl, tag_ids: [] }
      const relational = { user_id: session.user.id, id: record.id, matter_id: record.matter_id, title: p.subject, file_name: p.fileName, mime_type: 'application/pdf', tag_ids: [], payload: documentRow, updated_at: new Date().toISOString() }
      const { error } = await supabase.from('mio_documents').upsert(relational, { onConflict: 'user_id,id' })
      if (error) throw new Error('PDF copies were saved, but Mio document registration failed. Retry to finish without creating duplicate files.')
      const merged = [...(mioEmailDocumentsRef.current || []).filter(row => String(row.id) !== record.id), documentRow]
      await saveMioStateKeyNow('caseControllerDocuments', JSON.stringify(stripLargeFileData(merged)), { throwOnError: true })
      mioEmailDocumentsRef.current = merged; setDocuments(merged)
    },
  })
  function mioEmailArchiveDefaults(matterId) {
    return mioEmailMatterRoot(matterEfileFolderForId(matterId))
  }
