// Paralegal work-tracking routes: persistent assignments (with matter subtasks),
// proposed billing activities (with review), and merged matter activity history.
// Served by /api/paralegal.js via ?action=assignments / billing_activities / activity_history.
import { requireParalegalUser } from './auth.js'
import { createWorkTracker } from './workTracker.js'

// Divide an assignment into one subtask per matter. Returns the created items.
async function splitIntoItems(tracker, userId, assignment, instruction) {
  const matterIds = (assignment.matterIds || []).filter(Boolean)
  if (!matterIds.length) return []
  const items = []
  for (const matterId of matterIds) {
    const item = await tracker.createItem({ userId, assignmentId: assignment.id, matterId, description: `${instruction} — matter ${matterId}` })
    items.push(item)
  }
  return items
}

export async function assignmentsRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    const tracker = createWorkTracker()
    const body = req.body || {}

    if (req.method === 'GET') {
      const assignments = await tracker.listAssignments(user.id)
      const items = await tracker.listItems(user.id)
      return res.status(200).json({ ok: true, assignments, items })
    }

    if (req.method === 'POST') {
      const instruction = String(body.instruction || '').trim()
      if (!instruction) return res.status(400).json({ ok: false, error: 'An instruction is required to create an assignment.' })
      const matterIds = Array.isArray(body.matterIds) ? body.matterIds.map(String).filter(Boolean) : []
      const assignment = await tracker.createAssignment({ userId: user.id, instruction, matterIds, parentId: body.parentId || null })
      const items = await splitIntoItems(tracker, user.id, assignment, instruction)
      return res.status(201).json({ ok: true, assignment, items })
    }

    if (req.method === 'PATCH') {
      const id = String(body.id || '')
      if (!id) return res.status(400).json({ ok: false, error: 'An assignment id is required.' })
      const patch = {}
      if (body.status !== undefined) patch.status = body.status
      if (body.matterIds !== undefined) patch.matterIds = Array.isArray(body.matterIds) ? body.matterIds.map(String) : []
      if (body.completionSummary !== undefined) patch.completionSummary = String(body.completionSummary)
      if (body.error !== undefined) patch.error = String(body.error)
      const assignment = await tracker.updateAssignment(user.id, id, patch)
      if (!assignment) return res.status(404).json({ ok: false, error: 'Assignment not found.' })
      return res.status(200).json({ ok: true, assignment })
    }

    if (req.method === 'DELETE') {
      const id = String(body.id || '')
      if (!id) return res.status(400).json({ ok: false, error: 'An assignment id is required.' })
      const assignment = await tracker.updateAssignment(user.id, id, { status: 'cancelled', completedAt: new Date().toISOString() })
      if (!assignment) return res.status(404).json({ ok: false, error: 'Assignment not found.' })
      return res.status(200).json({ ok: true, assignment })
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Assignment action failed.' })
  }
}

function duplicateGroups(activities) {
  const groups = new Map()
  for (const a of activities) {
    const key = `${a.matterId || ''}|${String(a.description || '').trim().toLowerCase()}|${String(a.activityDate || '').slice(0, 10)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(a)
  }
  return [...groups.values()].filter((g) => g.length > 1)
}

export async function billingRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    const tracker = createWorkTracker()
    const body = req.body || {}

    if (req.method === 'GET') {
      const activities = await tracker.listBillingActivities(user.id, { status: body.status || null, matterId: body.matterId || null })
      const duplicates = duplicateGroups(activities)
      const existingKeys = await tracker.listExistingBillingKeys(user.id)
      const existingSet = new Set(existingKeys.map((k) => `${k.matterId}|${k.description}|${k.date}`))
      const flagged = activities.map((a) => ({ ...a, duplicateOfExisting: existingSet.has(`${a.matterId || ''}|${String(a.description || '').trim().toLowerCase()}|${String(a.activityDate || '').slice(0, 10)}`) }))
      return res.status(200).json({ ok: true, activities: flagged, duplicates, existingKeys })
    }

    if (req.method === 'POST') {
      // Bulk review.
      if (Array.isArray(body.ids) && body.ids.length) {
        const reviewStatus = String(body.reviewStatus || '')
        if (!['approved', 'rejected', 'nonbillable'].includes(reviewStatus)) return res.status(400).json({ ok: false, error: 'reviewStatus must be approved, rejected, or nonbillable.' })
        if (reviewStatus === 'approved' && !(Number(body.rate) > 0)) return res.status(400).json({ ok: false, error: 'Set a positive billing rate before approving.' })
        const reviewed = []
        for (const rawId of body.ids) {
          const id = String(rawId)
          const a = await tracker.reviewBillingActivity(user.id, id, { reviewStatus, approvedDurationMs: body.approvedDurationMs, reviewingUserId: user.id })
          if (reviewStatus === 'approved' && a) {
            const entryId = await tracker.postBillingEntry({ userId: user.id, activity: a, rate: body.rate })
            await tracker.reviewBillingActivity(user.id, id, { billingEntryId: entryId })
            if (a) a.billingEntryId = entryId
          }
          reviewed.push(a)
        }
        return res.status(200).json({ ok: true, activities: reviewed })
      }

      // Combine several proposed activities into one.
      if (Array.isArray(body.combine) && body.combine.length > 1) {
        const all = await tracker.listBillingActivities(user.id, { status: 'proposed' })
        const chosen = all.filter((a) => body.combine.includes(a.id))
        if (!chosen.length) return res.status(400).json({ ok: false, error: 'No proposed activities to combine.' })
        const first = chosen[0]
        const combined = await tracker.createBillingActivity({
          userId: user.id,
          matterId: first.matterId,
          assignmentId: first.assignmentId,
          description: body.description || chosen.map((c) => c.description).join('; '),
          aiDurationMs: chosen.reduce((s, c) => s + (Number(c.aiDurationMs) || 0), 0),
          suggestedDurationMs: chosen.reduce((s, c) => s + (Number(c.suggestedDurationMs) || 0), 0),
          durationBasis: `Combined from ${chosen.length} activities`,
          classification: first.classification,
          suggestionBasis: `Combined from ${chosen.map((c) => c.id).join(', ')}`,
        })
        for (const c of chosen) await tracker.reviewBillingActivity(user.id, c.id, { reviewStatus: 'nonbillable' })
        return res.status(201).json({ ok: true, activity: combined })
      }

      // Split one proposed activity into several.
      if (body.split && body.split.id) {
        const id = String(body.split.id)
        const all = await tracker.listBillingActivities(user.id, { status: 'proposed' })
        const source = all.find((a) => a.id === id)
        if (!source) return res.status(404).json({ ok: false, error: 'Billing activity not found.' })
        const count = Math.max(2, Number(body.split.count) || 2)
        const descriptions = Array.isArray(body.split.descriptions) && body.split.descriptions.length ? body.split.descriptions : null
        const split = []
        for (let n = 0; n < count; n++) {
          const activity = await tracker.createBillingActivity({
            userId: user.id,
            matterId: source.matterId,
            assignmentId: source.assignmentId,
            description: descriptions ? (descriptions[n] || source.description) : `${source.description} (part ${n + 1} of ${count})`,
            aiDurationMs: Math.round((Number(source.aiDurationMs) || 0) / count),
            suggestedDurationMs: 0,
            durationBasis: `Split from ${source.id}`,
            suggestionBasis: `Split from ${source.id} (part ${n + 1} of ${count})`,
            classification: source.classification,
          })
          split.push(activity)
        }
        await tracker.reviewBillingActivity(user.id, id, { reviewStatus: 'nonbillable' })
        return res.status(201).json({ ok: true, activities: split })
      }

      // Single review (approve/reject/nonbillable/edit).
      if (body.id) {
        const id = String(body.id)
        const reviewStatus = String(body.reviewStatus || '')
        if (!['approved', 'rejected', 'nonbillable'].includes(reviewStatus)) return res.status(400).json({ ok: false, error: 'reviewStatus must be approved, rejected, or nonbillable.' })
        if (reviewStatus === 'approved' && !(Number(body.approvedDurationMs) > 0)) return res.status(400).json({ ok: false, error: 'Set an approved billable duration before approving.' })
        if (reviewStatus === 'approved' && !(Number(body.rate) > 0)) return res.status(400).json({ ok: false, error: 'Set a positive billing rate before approving.' })
        const activity = await tracker.reviewBillingActivity(user.id, id, {
          reviewStatus,
          approvedDurationMs: body.approvedDurationMs,
          reviewingUserId: user.id,
          description: body.description,
          suggestedDurationMs: body.suggestedDurationMs,
        })
        if (!activity) return res.status(404).json({ ok: false, error: 'Billing activity not found.' })
        if (reviewStatus === 'approved') {
          const entryId = await tracker.postBillingEntry({ userId: user.id, activity, rate: body.rate })
          await tracker.reviewBillingActivity(user.id, id, { billingEntryId: entryId })
          activity.billingEntryId = entryId
        }
        return res.status(200).json({ ok: true, activity })
      }

      // Create a proposed activity.
      const description = String(body.description || '').trim()
      if (!description) return res.status(400).json({ ok: false, error: 'A description is required.' })
      const activity = await tracker.createBillingActivity({
        userId: user.id,
        matterId: body.matterId || null,
        assignmentId: body.assignmentId || null,
        itemId: body.itemId || null,
        description,
        aiDurationMs: body.aiDurationMs,
        suggestedDurationMs: body.suggestedDurationMs,
        durationBasis: body.durationBasis,
        suggestionBasis: body.suggestionBasis,
        reviewDurationMs: body.reviewDurationMs,
        classification: body.classification,
        references: body.references,
      })
      return res.status(201).json({ ok: true, activity })
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Billing action failed.' })
  }
}

export async function activityRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const matterId = String(req.query.matterId || '').trim() || null
    const tracker = createWorkTracker()
    const [assignments, items, billing] = await Promise.all([
      tracker.listAssignments(user.id),
      tracker.listItems(user.id),
      tracker.listBillingActivities(user.id),
    ])
    const scopedAssignments = matterId ? assignments.filter((a) => (a.matterIds || []).includes(matterId)) : assignments
    const scopedItems = matterId ? items.filter((i) => i.matterId === matterId) : items
    const scopedBilling = matterId ? billing.filter((b) => b.matterId === matterId) : billing
    return res.status(200).json({ ok: true, matterId, assignments: scopedAssignments, items: scopedItems, billing: scopedBilling })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Activity history failed.' })
  }
}

export async function briefingRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const user = await requireParalegalUser(req)
    if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed.' })
    const tracker = createWorkTracker()
    const [assignments, billing] = await Promise.all([tracker.listAssignments(user.id), tracker.listBillingActivities(user.id)])
    const now = new Date()
    const today = now.toISOString().slice(0, 10)
    const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10)
    const open = assignments.filter((a) => ['running', 'in_progress', 'awaiting'].includes(a.status))
    const awaiting = assignments.filter((a) => a.status === 'awaiting')
    const waitingCourt = awaiting.filter((a) => /court/i.test(a.awaiting || ''))
    const dueToday = awaiting.filter((a) => a.followUpDate && String(a.followUpDate).slice(0, 10) <= today)
    const needsApproval = billing.filter((b) => b.reviewStatus === 'proposed')
    const doneYesterday = assignments.filter((a) => a.status === 'completed' && String(a.completedAt || '').slice(0, 10) === yesterday)
    return res.status(200).json({
      ok: true,
      briefing: {
        workingOn: open,
        completedYesterday: doneYesterday,
        needsApproval,
        waitingOnCourt: waitingCourt,
        followUpToday: dueToday,
        billingReviewCount: needsApproval.length,
      },
    })
  } catch (error) {
    return res.status(error.statusCode || 500).json({ ok: false, error: error.message || 'Briefing failed.' })
  }
}
