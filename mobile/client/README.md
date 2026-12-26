# Mio Client Portal mobile app (0.1.0)

React Native + Expo pilot for iOS and Android, matching the approach used in BeveridgePilot. A separate native shell hosts only the existing client-facing Mio React portal. This is a development milestone, not a production release.

## Run

From this directory, use Node 20.19.4 or later:

- `npm install`
- `npm test` — synthetic, offline navigation checks.
- `npx expo start` — open in a compatible Expo development environment.
- `npm run bundle` — export Android and iOS JavaScript bundles.
- `npx eas-cli build --platform android --profile preview` — internal APK after configuring Expo account/build credentials.
- `npx eas-cli build --platform ios --profile preview` — internal iOS build after configuring Apple credentials and device registration.

The package/bundle identifier is a provisional choice; confirm ownership and availability before store release. Do not run store submissions until the firm approves the app.

## Integration

- Portal: `https://case-controller-mio.vercel.app/?client-portal=1`.
- Client sign-in, invitation and reset, assigned matters, fee agreements, intake forms, discovery, document requests, property/debt inventory and invoices/payments use the existing server-authorized portal; section controls are unchanged.
- The existing server uses Secure, HttpOnly, SameSite=Strict cookies and per-matter grants. No Supabase keys, service account passwords, client data, or bearer-token storage are added to this app.
- Only client portal and fee-agreement pages may be top-level internal routes; approved payment providers and signed storage URLs can be opened in a browser with explicit confirmation. Unauthorized routes are blocked. This client routing filter is defense-in-depth; it does not replace the server's authorization checks.
- Invitation/reset email links currently open in the system browser. Users can copy and paste them in **Open link**; never log these links. Verified Android App Links and iOS Universal Links are not configured yet.
- The web portal retains its own discovery draft storage and behavior. The app disables HTTP caching and Android backup, but WebView storage can still contain local drafts. The background overlay is best-effort and does not guarantee OS screenshot or task-switcher protection.

## Release gates

1. Confirm app branding, identifier, staging environment, and app store accounts.
2. Test on physical Android and iOS devices using synthetic accounts with separate matters, revoked grants and expired sessions. Confirm sign in/out/forgot password/invites, all enabled portal sections, upload camera/files, response autosave and retry, fee-agreement signing, payment return/refresh, multi-matter and accessibility.
3. Implement and verify confidential PDF/blob download support: WebView support differs by platform; existing invoice PDFs and discovery drafts use blob downloads and are not proven to save in this pilot. Signing PDF display and provider handoffs must also be verified.
4. Review local discovery draft data, data clearing, session timeout, app privacy, mobile keyboard/safe-area layouts, and logged-out behavior before allowing actual client accounts.
5. Configure signed builds, test distribution, universal/app links, and then store privacy/disclosure review. No production database changes or live client testing are required for this first development step.

Do not distribute the pilot to actual clients before the release gates pass.
