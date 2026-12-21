// Approval-gated email actions for the Paralegal (Phase 2).
// Reuses the email dashboard's token store + Graph client, and the
// provider-neutral Need to Set controller for draft composition and review.
import { createNeedToSetController } from '../../src/paralegal/need-to-set-controller.mjs'
import { composeScheduleEmail } from './emailCompose.js'

const PRIMARY_MAILBOX = 'ben@beveridgelawfirm.com'

export function createEmailActions({ reviews, history, tokenStore, connection, graphMail, accountEmail = PRIMARY_MAILBOX } = {}) {
  async function token(userId) {
    const t = await connection(tokenStore, userId, accountEmail)
    if (!t) throw Object.assign(new Error('Connect Outlook before email actions.'), { code: 'EMAIL_NOT_CONNECTED', statusCode: 409 })
    return t
  }

  async function prepareEmail({ userId, taskId, action, instruction = '', contacts = {}, tasks = [] }) {
    const controller = createNeedToSetController({
      getSession: async () => ({ ownerId: userId, ready: true }),
      readTasks: async () => tasks,
      composeEmail: async (_owner, task, command) => composeScheduleEmail(task, { action: command.action, instruction: command.instruction, contacts }),
      reviews,
    })
    const review = await controller.prepare({ taskId, action, instruction })
    await history.record({ userId, matterId: taskId, action: 'email_prepare', status: 'awaiting_approval', payload: { reviewId: review.id, action, subject: review.email.subject } })
    return review
  }

  async function sendEmail({ userId, reviewId }) {
    const record = await reviews.load(userId, reviewId)
    if (!record) throw Object.assign(new Error('Review not found.'), { code: 'REVIEW_NOT_FOUND', statusCode: 404 })
    if (Date.parse(record.expiresAt) <= Date.now()) throw Object.assign(new Error('Review expired; prepare a fresh draft.'), { code: 'REVIEW_EXPIRED', statusCode: 409 })
    // Explicit attorney approval gate: the agent can prepare but never send an
    // unapproved draft. Approval is a separate user action.
    if (record.approved !== true) throw Object.assign(new Error('This draft has not been approved. The attorney must approve the review card before it can be sent.'), { code: 'REVIEW_NOT_APPROVED', statusCode: 409 })
    const t = await token(userId)
    const actionId = await history.record({ userId, matterId: record.taskId, action: 'email_send', status: 'pending', payload: { reviewId } })
    try {
      const { status } = await graphMail.sendMail({
        accessToken: t.accessToken,
        accountEmail,
        message: {
          subject: record.email.subject,
          body: { contentType: 'Text', content: record.email.body },
          toRecipients: record.email.to.map((address) => ({ emailAddress: { address } })),
        },
      })
      const result = { status, note: 'Accepted for sending; delivery is confirmed by the provider separately.' }
      await history.complete(actionId, { status: 'completed', result })
      return result
    } catch (error) {
      await history.complete(actionId, { status: 'failed', error: error.message })
      throw error
    }
  }

  async function searchEmail({ userId, query = '', matter = {} }) {
    const t = await token(userId)
    // Matter-specific search terms: cause number first (most specific), then client /
    // counsel / party names and the matter name. Any explicit query is appended.
    const terms = [matter.causeNumber, matter.clientName, matter.opposingCounsel, matter.opposingParty, matter.matterName, query]
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 3)
    const unique = [...new Set(terms)]
    const searchQ = unique.length
      ? { $search: unique.map((s) => `"${s.replace(/"/g, '')}"`).join(' OR ') }
      : {}
    // Search the inbox and sent items, plus any connected top-level mail folders.
    const folderIds = ['inbox', 'sentitems']
    try {
      const { data: folders } = await graphMail.listMailFolders({ accessToken: t.accessToken, accountEmail })
      for (const folder of (folders?.value || [])) {
        if (folder.id && !folderIds.includes(folder.id)) folderIds.push(folder.id)
      }
    } catch { /* folders listing is best-effort */ }
    const results = []
    for (const folderId of folderIds.slice(0, 8)) {
      try {
        const { data } = await graphMail.listFolderMessages({
          accessToken: t.accessToken,
          accountEmail,
          folderId,
          query: { $top: 25, $select: 'id,subject,from,toRecipients,receivedDateTime,bodyPreview', ...searchQ },
        })
        for (const message of (data?.value || [])) results.push({ ...message, folderId })
      } catch { /* an unreadable folder is skipped */ }
    }
    return results
  }

  async function rejectEmail({ userId, reviewId }) {
    const record = await reviews.load(userId, reviewId)
    if (!record) throw Object.assign(new Error('Review not found.'), { code: 'REVIEW_NOT_FOUND', statusCode: 404 })
    await reviews.remove(reviewId)
    await history.record({ userId, matterId: record.taskId, action: 'email_reject', status: 'completed', payload: { reviewId, subject: record.email.subject } })
    return { ok: true, rejected: true }
  }

  async function approveEmail({ userId, reviewId }) {
    const record = await reviews.load(userId, reviewId)
    if (!record) throw Object.assign(new Error('Review not found.'), { code: 'REVIEW_NOT_FOUND', statusCode: 404 })
    if (Date.parse(record.expiresAt) <= Date.now()) throw Object.assign(new Error('Review expired; prepare a fresh draft.'), { code: 'REVIEW_EXPIRED', statusCode: 409 })
    await reviews.approve(userId, reviewId)
    await history.record({ userId, matterId: record.taskId, action: 'email_approve', status: 'completed', payload: { reviewId, subject: record.email.subject } })
    return { ok: true, approved: true, reviewId }
  }

  async function listReviews({ userId }) {
    return reviews.list(userId)
  }

  return Object.freeze({ prepareEmail, sendEmail, searchEmail, rejectEmail, approveEmail, listReviews })
}
