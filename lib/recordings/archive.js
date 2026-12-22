// OneDrive archival for confirmed recordings.
//
// Writes original audio, a timestamped transcript (machine-readable JSON + plain
// text), and an optional summary into the matter's OneDrive folder
// (`Matters/<matterName>/Communications/Recordings`). Uses the existing Microsoft
// delegated token and Graph client. The provider's expiring download URL is never
// used as durable storage; the returned checksums let the caller verify the write.

import { sha256Hex } from './providers.js'

export function createArchiveService({ loadToken, graphImpl, now = () => new Date().toISOString() }) {
  async function withToken(fn) {
    const token = await loadToken()
    if (!token?.accessToken) throw Object.assign(new Error('Connect Outlook before archiving recordings.'), { code: 'MS_NO_TOKEN', statusCode: 409 })
    return fn(token.accessToken)
  }

  async function findOrCreateFolder(accessToken, parentId, name) {
    const found = await graphImpl.findDriveItemByPath({ accessToken, folderPath: name })
    if (found?.data?.id) return found.data.id
    const created = await graphImpl.createDriveFolder({ accessToken, parentId, name })
    if (!created?.data?.id) throw Object.assign(new Error(`Could not create OneDrive folder "${name}".`), { code: 'ARCHIVE_FOLDER_FAILED' })
    return created.data.id
  }

  // Resolve the target `Recordings` folder for a matter (creating it as needed).
  async function resolveRecordingsFolder(accessToken, matterName) {
    const matterId = await findOrCreateFolder(accessToken, 'root', `Matters/${matterName}`)
    const commsId = await findOrCreateFolder(accessToken, matterId, 'Communications')
    return findOrCreateFolder(accessToken, commsId, 'Recordings')
  }

  async function archiveRecording({ matterName, recording, audioBytes, audioContentType = 'application/octet-stream', transcriptSegments = [], summary = '' }) {
    return withToken(async (accessToken) => {
      const folderId = await resolveRecordingsFolder(accessToken, matterName)
      const stamp = String(recording?.startedAt || now()).replace(/[:.]/g, '-')
      const audioChecksum = audioBytes ? sha256Hex(audioBytes) : null

      const audio = audioBytes
        ? await graphImpl.uploadDriveItem({ accessToken, parentId: folderId, fileName: `${stamp}-${recording.sourceRecordingId}.audio`, content: audioBytes, contentType: audioContentType })
        : null

      const segments = Array.isArray(transcriptSegments) ? transcriptSegments : []
      const plainText = segments.map((s) => `[${s.startSec ?? 0}-${s.endSec ?? 0}]${s.speaker ? ` ${s.speaker}:` : ''} ${s.text || ''}`).join('\n')
      const transcriptJson = await graphImpl.uploadDriveItem({
        accessToken, parentId: folderId, fileName: `${stamp}-transcript.json`,
        content: JSON.stringify({ startedAt: recording?.startedAt || null, source: recording?.source, sourceRecordingId: recording?.sourceRecordingId, segments }, null, 2),
        contentType: 'application/json',
      })
      const transcriptTxt = await graphImpl.uploadDriveItem({
        accessToken, parentId: folderId, fileName: `${stamp}-transcript.txt`,
        content: plainText, contentType: 'text/plain',
      })
      const summaryItem = summary
        ? await graphImpl.uploadDriveItem({ accessToken, parentId: folderId, fileName: `${stamp}-summary.txt`, content: summary, contentType: 'text/plain' })
        : null

      return {
        folderId,
        audioItemId: audio?.data?.id || null,
        audioChecksum,
        transcriptJsonItemId: transcriptJson?.data?.id || null,
        transcriptTxtItemId: transcriptTxt?.data?.id || null,
        summaryItemId: summaryItem?.data?.id || null,
        verifiedAt: now(),
      }
    })
  }

  return Object.freeze({ resolveRecordingsFolder, archiveRecording })
}
