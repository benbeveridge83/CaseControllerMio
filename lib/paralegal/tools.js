// Model-independent tool definitions for the Paralegal.
//
// These tool schemas are provider-agnostic (the OpenAI function-calling shape,
// which Claude and DeepSeek also accept with a thin mapping), so the agent's
// underlying functions work with Claude, ChatGPT, or DeepSeek without being
// rebuilt. `dispatchParalegalTool` routes a tool call to the injected adapters.

export const PARALEGAL_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'need_to_set_list',
      description: 'List the current Need to Set tasks. Read-only; changes nothing.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'need_to_set_detail',
      description: 'Read one Need to Set task by its exact id.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string', description: 'Exact task id returned by need_to_set_list' } },
        required: ['taskId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'email_search',
      description: 'Search the connected mailbox for messages related to a matter or setting.',
      parameters: {
        type: 'object',
        properties: {
          matterId: { type: 'string', description: 'Optional matter id' },
          query: { type: 'string', description: 'Optional subject/sender search text' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'email_prepare',
      description: 'Prepare an email draft for review. Never sends.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          action: { type: 'string', enum: ['draft_date_request', 'draft_follow_up', 'draft_client_update'] },
          instruction: { type: 'string' },
        },
        required: ['taskId', 'action'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'email_send',
      description: 'Send an email draft after explicit approval.',
      parameters: {
        type: 'object',
        properties: { reviewId: { type: 'string' } },
        required: ['reviewId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calendar_create',
      description: "Create an event in Mio's calendar (tentative hold or approved event).",
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          start_date: { type: 'string' },
          end_date: { type: 'string' },
          start_time: { type: 'string' },
          end_time: { type: 'string' },
          matter_id: { type: 'string' },
        },
        required: ['title', 'start_date'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calendar_list',
      description: "List Mio calendar events (read-only) for a date range. Use to answer questions about today, tomorrow, next week, or any requested dates; identify hearings, mediations, deadlines, and scheduling conflicts; and associate events with matters. Never modifies the calendar.",
      parameters: {
        type: 'object',
        properties: {
          range: { type: 'string', enum: ['today', 'tomorrow', 'this_week', 'next_week'], description: 'A common date-range keyword. Ignored when startDate is provided.' },
          startDate: { type: 'string', description: 'ISO start date (YYYY-MM-DD), inclusive.' },
          endDate: { type: 'string', description: 'ISO end date (YYYY-MM-DD), inclusive.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calendar_update',
      description: 'Update or reschedule an existing Mio calendar event.',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string' },
          title: { type: 'string' },
          start_date: { type: 'string' },
          end_date: { type: 'string' },
          start_time: { type: 'string' },
          end_time: { type: 'string' },
        },
        required: ['eventId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'email_reject',
      description: 'Reject a prepared email draft so it is not sent.',
      parameters: {
        type: 'object',
        properties: { reviewId: { type: 'string' } },
        required: ['reviewId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'incoming_read',
      description: 'Read recent inbox replies, associate them with matters, and suggest next steps.',
      parameters: {
        type: 'object',
        properties: { top: { type: 'number' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_follow_up',
      description: 'Record an outstanding item the assignment is waiting on (court response, user approval, client input). Keeps the assignment open for later follow-up.',
      parameters: {
        type: 'object',
        properties: {
          matterId: { type: 'string', description: 'The matter id this follow-up belongs to' },
          awaiting: { type: 'string', description: 'What the assignment is waiting for (e.g. court response, user approval, client documents)' },
          nextAction: { type: 'string', description: 'The next required action once the outstanding item resolves' },
          followUpDate: { type: 'string', description: 'Optional ISO date to follow up' },
        },
        required: ['awaiting'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_reminder',
      description: 'Set or clear a follow-up reminder date on a tracked assignment so it resurfaces in the briefing when due.',
      parameters: {
        type: 'object',
        properties: {
          assignmentId: { type: 'string', description: 'Assignment id to attach the reminder to' },
          followUpDate: { type: 'string', description: 'ISO datetime the reminder is due, or null to clear' },
        },
        required: ['assignmentId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'due_reminders',
      description: 'List tracked assignments whose follow-up reminder is due now. Read-only.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
])

export async function dispatchParalegalTool(name, args, ctx) {
  switch (name) {
    case 'need_to_set_list': return ctx.listTasks()
    case 'need_to_set_detail': return ctx.getTask(args?.taskId)
    case 'email_search': return ctx.searchEmail(args || {})
    case 'email_prepare': return ctx.prepareEmail(args || {})
    case 'email_send': return ctx.sendEmail(args?.reviewId)
    case 'calendar_create': return ctx.createCalendarEvent(args || {})
    case 'calendar_list': return ctx.listCalendarEvents(args || {})
    case 'calendar_update': return ctx.updateCalendarEvent(args?.eventId, args || {})
    case 'email_reject': return ctx.rejectEmail(args?.reviewId)
    case 'incoming_read': return ctx.incomingRead(args || {})
    case 'record_follow_up': return ctx.recordFollowUp(args || {})
    case 'set_reminder': return ctx.setReminder(args || {})
    case 'due_reminders': return ctx.dueReminders()
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }
}
