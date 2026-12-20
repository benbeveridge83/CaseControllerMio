# Tyler Stage signing certificate — security + rotation

## Current state (problem)

- `CaseControllerMio.pfx` (in the OneDrive `Documents\Apps\Case Controller Mio` folder) is the
  Tyler-issued signing certificate for Case Controller Mio, **with a private key**.
- It opens with an **empty password** and is stored in a **cloud-synced** folder.

This means anyone with access to that OneDrive location (or a sync/account compromise)
can extract the private key. Treat the key material as **compromised** until it is re-keyed
and rotated.

## Recommendation

**Rotate the certificate.** Because the key had no password and sat in cloud storage, request a
new Tyler-issued X.509 certificate via a Tyler Customer Portal ticket (EFSP name **Case Controller Mio**,
state Texas, callback URL `https://case-controller-mio.vercel.app/api/tyler-efm-callback`).

In the meantime (or as the permanent fix if rotation is delayed):

## Secure migration to Vercel server-side config

The transport reads these env vars (`lib/efiling/tylerStageConfig.js`):

- `TYLER_EFM_STAGE_FILING_ENDPOINT`
- `TYLER_EFM_STAGE_FIRM_SERVICE_ENDPOINT`
- `TYLER_EFM_STAGE_SIGNING_CERT` (PEM)
- `TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY` (PEM)
- `TYLER_EFM_STAGE_TRUSTED_RESPONSE_CERT` (PEM)
- `TYLER_EFM_STAGE_SENDING_MDE_LOCATION_ID`

Steps (run locally, never commit the key):

1. Re-key the PFX with a strong password:
   `openssl pkcs12 -in CaseControllerMio.pfx -out rekeyed.p12 -aes256` (choose a strong password)
2. Export the PEMs:
   `openssl pkcs12 -in rekeyed.p12 -clcerts -nokeys -out cert.pem`
   `openssl pkcs12 -in rekeyed.p12 -nocerts -nodes -out key.pem`
3. Add them to Vercel (values are encrypted at rest):
   `vercel env add TYLER_EFM_STAGE_SIGNING_CERT production < cert.pem`
   `vercel env add TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY production < key.pem`
   (repeat for the endpoint URLs and the other `TYLER_EFM_*` values)
4. Delete the OneDrive copy of the PFX and the local PEMs after verification.

Never place the private key in the repository, in a browser bundle, in logs, or in a public preview.
