// Incoming email: read replies, match them to matters, and suggest the next
// Need to Set step. Read-only — never mutates workflow state.
import { buildMatterIndex, matchMessageToMatters } from '../email/matching.js'

export function createIncoming({ tokenStore, connection, graphMail, accountEmail = 'ben@beveridgelawfirm.com' } = {}) {
  async function readReplies({ userId, folderId = 'inbox', top = 50 }) {
    const t = await connection(tokenStore, userId, accountEmail)
    if (!t) throw Object.assign(new Error('Connect Outlook before reading replies.'), { code: 'EMAIL_NOT_CONNECTED', statusCode: 409 })
    const { data } = await graphMail.listFolderMessages({ accessToken: t.accessToken, accountEmail, folderId, query: { $top: top } })
    return (data && data.value) || []
  }

  function matchToMatters(messages = [], matters = []) {
    const index = buildMatterIndex(matters)
    return messages.map((message) => ({ message, matches: matchMessageToMatters(message, matters, index) }))
  }

  function suggestNextStep(matched) {
    const text = `${matched?.message?.subject || ''} ${matched?.message?.bodyPreview || ''}`
    const lower = text.toLowerCase()
    if (/(available|dates|propose|offer|times|open)/.test(lower)) return 'Received proposed dates — present them for Ben to approve or counter.'
    if (/(confirm|confirmed|set for|order|hearing)/.test(lower)) return 'Confirmation received — verify against the setting and advance only on real confirmation.'
    if (/(conflict|unavailable|cannot|can't|busy)/.test(lower)) return 'Conflict reported — find alternative dates and re-coordinate.'
    return 'Reply received — review the thread and decide the next step.'
  }

  // Lightweight matter association by name (no email-address index required).
  // For a reply, return the task whose matterName/clientName appears in the text.
  function associateByNames(messages = [], tasks = []) {
    return messages.map((message) => {
      const text = `${message.subject || ''} ${message.bodyPreview || ''}`
      const lower = text.toLowerCase()
      const match = tasks.find((task) => {
        const names = [task.matterName, task.clientName].filter(Boolean)
        return names.some((name) => name && lower.includes(String(name).toLowerCase()))
      })
      return {
        message,
        matterId: match?.matterId || match?.id || '',
        matterName: match?.matterName || '',
        suggestedNextStep: suggestNextStep({ message }),
      }
    })
  }

  return Object.freeze({ readReplies, matchToMatters, suggestNextStep, associateByNames })
}
