# Sangoma PBXact — Department Routing Configuration

These are the exact Sangoma configuration steps and credentials you need to
supply so Personal Injury and Family Law communications can be reliably
distinguished and access-scoped. Do not send credentials via chat/email/Git.

## IVR routing (Press 1 / Press 2)

Configure an inbound route (IVR / Digital Receptionist) on the PBXact admin
portal:

1. **Press 1 — Personal Injury**
   - Action: forward the call to **832-221-1998** (the Personal Injury line).
   - No-answer: after ~3 rings (≈18 seconds), route to the **dedicated Personal
     Injury voicemail box**.
2. **Press 2 — Family Law**
   - Action: preserve the existing telephone and voicemail routing (no change).

Mio derives the department from the DID the call arrived on (the `did`/`dst`
field in CDR), so the PI line **832-221-1998** maps to `personal_injury` and the
existing Family Law line maps to `family_law`. Keep these DIDs stable.

## What I need from you

| Item | Details |
| --- | --- |
| PBXact admin portal URL | hosted vs on-premises, edition/version |
| API module | confirm the **API** module is enabled |
| CDR GraphQL | confirm CDR module + GraphQL access is enabled; verify `uniqueid`, `linkedid`, `calldate`, `clid`, `src`, `dst`, `did`, `duration`, `billsec`, `disposition`, `recordingfile`, `channel`/voicemail indication |
| Call Recording | confirm server-side call recording is enabled for the PI + Family Law lines; provide recording retention |
| OAuth / API credentials | restricted **read-only** OAuth scopes for CDR + recordings (create in PBXact admin) |
| Audio export | a supported authenticated audio export/offload method (a recording filename is not a download endpoint) |
| Voicemail | how voicemail recordings/transcripts are exposed (box number, file path/API) so Mio can import them |
| DIDs to record | confirm the exact PI + Family Law inbound DIDs/queues |

## Code mapping (already implemented, synthetic data)

- `lib/recordings/fixtures.js` — `SANGOMA_ROUTING = { '8322211998': 'personal_injury', '15125550199': 'family_law' }`.
- `lib/recordings/sangomaAdapter.js` — derives `department`, `channel` (call/voicemail), and `missed` from CDR.
- Live credentials (OAuth token, audio export URL) replace the mock adapter once you supply the above; no real recording is enabled until you approve.

## Permissions (already implemented)

- `mio_department_memberships` grants a colleague access to a single department.
- A user with no membership rows is unrestricted (firm-wide); any rows make them restricted.
- Enforced at database (RLS), API, storage (authorized streaming URLs), and AI search levels.
- Restricted users can only see their department's **matters** (`matters.department` /
  `matter_department(matter_type)`) and **recordings**; firm-wide **accounting** tables
  (`mio_billing_entries`, `mio_billing_rates`) are denied to them entirely.

## Do not

- Expose the PBX admin port publicly, use unencrypted FTP, or use broad admin tokens.
- Enable recording for every extension; scope to the configured PI/Family Law lines and preserve opt-out/pause.
