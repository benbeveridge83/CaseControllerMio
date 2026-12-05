// Map a client-provided Need to Set snapshot into the controller's task shape,
// with a revision hash for staleness checks.
import { createHash } from 'node:crypto'

export function revisionFor(row) {
  return createHash('sha256').update(JSON.stringify([row.currentStep, row.latestUpdate, row.waitingOn, row.nextAction])).digest('hex').slice(0, 32)
}

export function mapSnapshotToTasks(snapshot = []) {
  return snapshot.map((row) => ({
    id: String(row.id || ''),
    matterId: String(row.matterId || ''),
    revision: revisionFor(row),
    matterName: String(row.matterName || ''),
    status: String(row.stage || ''),
    step: String(row.currentStep || ''),
    waitingOn: String(row.waitingOn || ''),
    nextAction: String(row.nextAction || ''),
    updatedAt: String(row.latestUpdate || '')
  }))
}
