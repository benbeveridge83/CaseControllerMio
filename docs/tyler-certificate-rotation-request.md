# Tyler certificate rotation — TCP request + secure key generation

## Reason

`CaseControllerMio.pfx` (the current Tyler-issued signing certificate) has an
**empty password** and is stored in a **cloud-synced OneDrive** folder. Treat the
private key as compromised. Request a replacement.

## TCP request (Tyler Customer Portal) — ready to paste

**Subject:** Replacement X.509 signing certificate — Case Controller Mio (Texas EFSP)

**Body:**

> EFSP name: **Case Controller Mio**
> State of integration: **Texas**
> Callback URL: `https://case-controller-mio.vercel.app/api/tyler-efm-callback`
>
> We are replacing our existing X.509 signing certificate. The current
> certificate/key was stored without a password in a cloud-synced location and we
> are treating it as potentially compromised. Please issue a replacement
> certificate from the attached CSR.
>
> Do **not** invalidate the existing certificate until the replacement is confirmed
> operational in Stage. (Attach `CaseControllerMio-new.csr`.)

## Secure key generation (run locally — the private key never leaves your machine)

```bash
# 1. Generate a new private key + certificate signing request (CSR). The .key
#    must never be uploaded, committed, or stored in OneDrive.
openssl req -new -newkey rsa:2048 -nodes \
  -keyout CaseControllerMio-new.key \
  -out    CaseControllerMio-new.csr \
  -subj  "/CN=https://case-controller-mio.vercel.app/O=Case Controller Mio/ST=TX/C=US"

# 2. Verify the CSR (read-only).
openssl req -in CaseControllerMio-new.csr -noout -subject

# 3. Submit CaseControllerMio-new.csr via the TCP ticket. Keep the .key in a
#    password manager / Vercel env only.
```

When Tyler returns the new certificate (PEM), add it to Vercel (`vercel env add
TYLER_EFM_STAGE_SIGNING_CERT production`) and install the matching private key as
`TYLER_EFM_STAGE_SIGNING_PRIVATE_KEY`. Only after Stage accepts the replacement
certificate should the old certificate be retired.
