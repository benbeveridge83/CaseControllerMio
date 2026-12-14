# Tyler Stage user authentication — verified contract + secure credential entry

## AuthenticateUser contract (verified against the live WSDL)

From `https://texas-stage.tylertech.cloud/EFM/EFMUserService.svc?xsd=xsd0`:

- SOAP action: `urn:tyler:efm:services/IEfmUserService/AuthenticateUser`
- SOAP body wrapper: `<AuthenticateUser xmlns="urn:tyler:efm:services">`
- Request child element name: **`<AuthenticateRequest>`** (not `AuthenticateUserRequest`)
- Request fields: `<Email>` and `<Password>` (namespace `urn:tyler:efm:services:schema:AuthenticateRequest`)
- Response: `<AuthenticateResponse>` → `<PasswordHash>` (GUID), `<UserID>`, `<Email>`, `<FirstName>`, `<LastName>`, `<Error><ErrorCode>/<ErrorText>`

The `PasswordHash` is what goes into the `UserNameHeader` of every subsequent
authenticated call (`GetPaymentAccountList`, `GetPaymentAccountTypeList`, …).

## Secure credential entry (keeps the password out of chat, logs, and history)

Never paste the password into chat. Set it as an environment variable for the
operator script instead.

PowerShell (does not echo to history if you use Read-Host -AsSecureString):

```powershell
$pwd = Read-Host -AsSecureString -Prompt 'Stage password'
$env:TYLER_STAGE_USER_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringUni(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pwd))
$env:TYLER_STAGE_CERT_PEM = Get-Content -Raw 'cert.pem'
$env:TYLER_STAGE_KEY_PEM  = Get-Content -Raw 'key.pem'
$env:TYLER_STAGE_USER_EMAIL = 'ben@beveridgelawfirm.com'
node scripts/tyler-stage-payment-accounts.mjs
Remove-Item Env:\TYLER_STAGE_USER_PASSWORD
```

bash:

```bash
read -s TYLER_STAGE_USER_PASSWORD   # types without echo
export TYLER_STAGE_USER_PASSWORD
export TYLER_STAGE_CERT_PEM="$(cat cert.pem)"
export TYLER_STAGE_KEY_PEM="$(cat key.pem)"
export TYLER_STAGE_USER_EMAIL='ben@beveridgelawfirm.com'
node scripts/tyler-stage-payment-accounts.mjs
unset TYLER_STAGE_USER_PASSWORD
```

The script prints only redacted account metadata (no password, no hash, no token).

## Remaining requirements for an authorized synthetic Stage filing

After the read-only tests pass, an authorized synthetic filing needs, from Tyler:

1. **Sending MDE location ID** (EFSP identifier).
2. **Texas Stage TOGA client key** (for fee payment).
3. **Callback registration confirmation** (NotifyFilingReviewComplete).
4. **Inbound signing certificate** (verify callbacks), if required.
5. A **Tyler-approved Stage test court + test case** (location ID + CaseTrackingID).
6. **Filing-code / document-type codes** valid for the test court.
7. Confirmation that `texas-stage.tylertech.cloud` is Case Controller Mio's Stage account.

Certification (later): Tyler/OCA diagnostic review + the ECF5 checklist, signed
Stage fixtures, and the EFSP Agreement.
