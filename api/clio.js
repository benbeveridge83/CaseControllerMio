// Consolidated Clio API. One Vercel function dispatches the old /api/clio/* URLs
// via vercel.json rewrites (?action=...), preserving every original URL, method,
// query string, request body, and response.
import balanceHistory from '../lib/clio/handlers/balance-history.js'
import clientBillingFields from '../lib/clio/handlers/client-billing-fields.js'
import financialFieldAcquisition from '../lib/clio/handlers/financial-field-acquisition.js'
import matters from '../lib/clio/handlers/matters.js'
import reportSnapshots from '../lib/clio/handlers/report-snapshots.js'
import trustManagementReport from '../lib/clio/handlers/trust-management-report.js'
import { requireParalegalUser } from '../lib/paralegal/auth.js'
import { requireFirmWideForUser } from '../lib/paralegal/matterAccess.js'

const HANDLERS = {
  balance_history: balanceHistory,
  client_billing_fields: clientBillingFields,
  financial_field_acquisition: financialFieldAcquisition,
  matters,
  report_snapshots: reportSnapshots,
  trust_management_report: trustManagementReport,
}

export default async function handler(req, res) {
  const action = String(req.query?.action || '')
  const fn = HANDLERS[action]
  if (!fn) return res.status(404).json({ error: 'Unknown Clio action.', ok: false })
  // Firm-wide gate: Clio accounting/billing is firm-wide only. A department-
  // restricted or unauthorized user is denied regardless of any Clio cookie.
  try {
    const user = await requireParalegalUser(req)
    await requireFirmWideForUser(user)
  } catch (error) {
    return res.status(error.statusCode || 401).json({ error: error.message || 'Unauthorized.', ok: false })
  }
  return fn(req, res)
}
