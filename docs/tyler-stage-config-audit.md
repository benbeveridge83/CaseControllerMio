# Tyler Stage configuration audit (Case Controller Mio)

Audited 2026-12-11 against the EFM v2026.2.2 package and the live Texas Stage
environment. Secrets were never printed; only names, public certificate metadata,
and redacted fingerprints are recorded.

## EFM reviewer access vs EFSP outbound filing access

These are different capabilities:

- **EFM reviewer access** — logging into `texas-review-stage.fileandserve.tylertech.cloud/queue` to
  *see/review* filings. This does **not** let Case Controller Mio submit filings.
- **EFSP outbound filing access** — the SOAP endpoints (`texas-stage.tylertech.cloud/efm/…`),
  the Tyler-issued X.509 signing certificate, and a firm user session, which Mio needs
  to call `ReviewFiling`, `GetFeesCalculation`, `GetPaymentAccountList`, etc.

## Configuration items

| Item | Exists | Where | Validated | Action remaining |
|---|---|---|---|---|
| Texas Stage host | ✅ | Derived from Site Access doc; live WSDL at `https://texas-stage.tylertech.cloud` | ✅ live WSDL + code-service returned 200 | Confirm `texas-stage` is our Stage account (doc's `efiletx-stage` host 404s) |
| Signing cert + private key | ✅ | `CaseControllerMio.pfx` (OneDrive, empty password) | ✅ signed code-service call → HTTP 200 | Move out of OneDrive, add a password, install PEM into Vercel env |
| Tyler root CA (public) | ✅ | `tylerofsefmrootsha2.crt.txt` | ⚠ not in machine trust store (chain build fails) | Decide trust install; not needed for outbound signing |
| Response-verification cert | ⚠ uncertain | `_.tylertech.cloud.crt` is an **expired TLS** cert, not the signing cert | ❌ | Obtain the EFM inbound signing cert (from the EFM UI) for callback verification |
| Sending MDE location ID | ❌ | — | — | Confirm from Tyler (EFSP identifier/URL) |
| Payment account IDs | ⚠ not yet | Requires authenticated `GetPaymentAccountList` | — | Requires the Stage user session (password hash / Okta token) |
| TOGA Stage URL (Texas) | ✅ | `https://togastage.efiletexas.gov/EPayments/Webs/EPayment.aspx` | — (reference) | None |
| TOGA client key (Texas) | ❌ | — | — | Request from Kathy |
| Callback URL | ✅ | `https://case-controller-mio.vercel.app/api/tyler-efm-callback` | ✅ deployed, GET 200 | Install signing cert + Tyler to confirm registration |
| Vercel `TYLER_EFM_*` env vars | ❌ | none set (verified via `vercel env ls`, names only) | — | Set endpoint + cert/key + response cert + sending MDE location |
| EFM user credentials (ben@…) | ✅ user-side | user portal login works | ✅ user logs in | Server needs the password hash / Okta token to call authenticated APIs |

## Live transport requirements (from the live WSDL) — NOT yet matched by Mio

The `BasicHttpBinding` on `texas-stage.tylertech.cloud` advertises:

- **MTOM** message encoding (multipart/related), not plain `text/xml`.
- **Basic256** algorithm suite (SHA-1 digests / RSA-SHA1), not RSA-SHA256.
- **X.509 endorsing token** (`EndorsingSupportingTokens`, `WssX509V3Token10`), with
  `BinarySecurityToken` + signature over the **Timestamp**.
- **UserNameHeader** (email + password hash) on authenticated operations; the hash
  comes from `AuthenticateUser` (password or Okta token).

The current `tylerStageTransport`/`tylerFirmServiceClient`/`tylerFeesClient` send
`text/xml`, sign with RSA-SHA256, omit the `UserNameHeader`, and verify a signed
response — which does **not** match this endpoint. These clients are unit-tested
against synthetic fixtures only and are **not yet Stage-validated**.

## Read-only result

`GET https://texas-stage.tylertech.cloud/CodeService/codes/location` with the
`tyl-efm-api` header (CMS-signed timestamp using `CaseControllerMio.pfx`) returned
**HTTP 200** with the location code table — the first authenticated read-only call
against Texas Stage. `GetPaymentAccountList` could not be run because it requires a
firm user session (password hash), which is not available to the agent.
