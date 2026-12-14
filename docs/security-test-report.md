# Tallymetrics Security Test Report

Last updated: December 13, 2026 · Tallymetrics 5.3.3

This report covers Tallymetrics's own attack tests: what was attacked, what held, and the weak points found. The tests are
in the repository and run in CI on every pull request, so a change that reopens a hole fails the build. They are not a
substitute for an independent penetration test.

## Scope and threat model

Tallymetrics has no server, no accounts and no network calls: all student data stays on the device. The attack surface is
therefore:

1. **Files the app reads:** sessions CSV, student spreadsheets, custom goal types, ABC and communication function lists, backups.
2. **Text people type,** shown again on every screen, report, PDF and print.
3. **Data at rest** on a lost or shared device, including someone with the browser's developer tools.
4. **The passcode, recovery key and Student Access Lock PIN.**
5. **Hosting:** the security policy and headers, framing, the HTTPS redirect, the service worker cache, the build output.
6. **The Android app:** exported components, shared files, device backups.

## Where the tests are

| Area | Tests | Runs |
|---|---|---|
| Imported files, exports, stored script | `src/lib/__tests__/security/attack-imports.test.ts`, `attack-exports.test.ts`, `attack-stored-script.test.tsx` (49 tests) | `npm test` |
| Stored data, passcode, recovery key, access lock | `attack-storage.test.ts`, `attack-passcode.test.ts`, `attack-access-lock.test.ts`, helper `harness.ts` (72 tests) | `npm test` |
| Weak points fixed in 5.3.2 | `attack-findings-fixed.test.ts` (13 tests; fail on 5.3.1) | `npm test` |
| Weak points fixed in 5.3.3 | `attack-lock-weak-points-fixed.test.ts` (3 tests; fail on 5.3.2) | `npm test` |
| Hosting, service worker, Android config | `attack-hosting-build.test.ts` (21 tests) | `npm test` |
| The built app in a real browser | `scripts/security-e2e.mjs` | `npm run test:security-e2e`, in CI after the build |

Where it could be done, each test was checked by removing the protection it covers and seeing the test fail.
The browser test also has a self-test mode (`SECURITY_E2E_SELF_TEST=1`) that plants an injection and must fail.

## What held

- **Script injection:** script payloads (`<img onerror>`, `<script>`, `<svg onload>`, `javascript:` links, `srcdoc`,
  CSS `@import`) in every name, note, goal, list, template, group and setting. They were shown as plain text on every
  page, in both a simulated and a real browser, with and without the security policy. No payload ran.
- **Spreadsheet formula injection:** 16 known formula payloads in every exported column, plus formulas built into the
  header row. All were neutralized, and plain negative numbers were kept.
- **Poisoned files:**
  - `__proto__` and `constructor` keys; edited, cut-off or copied checksums; fields of the wrong type; fake dates.
  - Rows claiming another student's ID, IDs that look like storage keys or file paths, and duplicate IDs.
  - Files over 10 MB.
  - All were refused or read safely. No file could rename, move or overwrite another student's records.
- **Data at rest, passcode on:**
  - No names, notes, IEP dates, goal text, passcode, recovery key or data key were readable anywhere in storage.
  - Every record is encrypted and bound to its place. 16 kinds of tampering were refused without overwriting the
    data: flipped bits, swapped or moved records, downgrades, and plain text on a sealed device.
  - 20 kinds of passcode-settings tampering, including setting the hashing rounds to 1, opened nothing.
- **Guessing the passcode:**
  - It is hashed with 600,000 PBKDF2-SHA-256 rounds, with a new random salt for each setup.
  - The lock screen locks out after 5 wrong guesses, escalating up to 60 minutes.
  - Wrong recovery keys are refused, and the recovery key itself can be locked out.
- **Student Access Lock PIN:** stored as a salted hash with 100,000 rounds, never in plain text. It locks out after 5
  wrong guesses, and after the 8th it allows one guess per hour.
- **Hosting:**
  - Framing by another site is blocked.
  - The security policy blocks inline and outside scripts, outbound requests, form posts and `<base>`.
  - No request leaves the app.
  - The HTTPS redirect can't be turned into an open redirect.
  - The service worker only caches successful same-site static files.
  - The build has no source maps or secrets.
- **Android:**
  - Only the launcher activity is exported, and the only permission is INTERNET.
  - Shared files are limited to `cache/shares/`.
  - Device backups exclude all app storage.
  - There's no remote server URL and no cleartext setting.

## Weak points found and fixed in 5.3.2

| # | Weakness | Fix |
|---|---|---|
| F1 | A crafted sessions file within the 10 MB limit could freeze the page for minutes, because the import checked each goal against every other goal. | Goals are found through lookups; files over 50,000 rows are refused. |
| F2 | An ID that every object already has (`constructor`, `__proto__`), placed in a backup or sessions file, broke Data Entry. | Such IDs are refused in backups and read as no ID in sessions files; Data Entry reads only its own entries. |
| F3 | ABC choices with those names were counted as nonsense text. | Choices are counted in a Map. |
| F4 | A custom goal type's colour could be any text, including CSS. | Only hex colours are accepted. |

## Weak points found by the storage tests

All of these need someone who already has the unlocked or locked device **and** the browser's developer tools.

| # | Weakness | Severity | Status |
|---|---|---|---|
| S1 | Deleting the passcode settings removes the lock screen. The main student lists stay encrypted and unreadable, but groups, ABC lists and new Data Entry notes were then saved as plain text over their encrypted copies. | Low–Medium | **Fixed in 5.3.3:** encrypted values without passcode settings read as damaged and can't be saved over or removed. |
| S2 | An older encrypted copy of a record can be put back, and a deleted record isn't noticed. Encryption ties a record to its place, not to its version. | Low | Open; would need an integrity layer |
| S3 | Setting the auto-lock time to a huge number in storage stopped auto-lock. | Low | **Fixed in 5.3.3:** only the times Settings offers are used. |
| S4 | Guess counters for the passcode and PIN are plain values and can be reset. For the passcode this gives nothing beyond offline guessing against 600,000 rounds; for the PIN a student with developer tools can skip the lockout. | Low | By design: a browser app can't keep a counter the device's user can't edit |
| S5 | A forged PIN record with a weak hash setting was accepted. That is no worse than deleting the PIN. | Low | **Fixed in 5.3.3:** records with fewer rounds than the app's are refused. |
| S6 | A 4-digit PIN can be guessed offline in a few minutes from a copy of storage. The PIN only guards unsaved Data Entry edits. | Info | By design |

Hardening notes with no exposure today:
- **Cleartext on older Android:** Android 7–8 allow cleartext traffic by default, and the app makes no network
  requests. Setting `usesCleartextTraffic="false"` would make this explicit.
- **Zod's eval check:** Zod runs one eval check that the security policy blocks, which is safe.
  `z.config({ jitless: true })` would remove it.
- **Unused Android config:** an unused Android `config.xml` allows all origins. Removing it would avoid confusing reviewers.

## Not covered

- The live Cloudflare and Netlify hosts and HTTPS/HSTS behaviour (checked from the configuration, not live).
- The Android app on a real device (checked from the manifest and configuration).
- Screen readers, memory or swap inspection, timing side channels, and changing the device clock.
- Real Excel or LibreOffice behaviour for formulas that follow a line break inside a cell.

An independent penetration test is still recommended before wide district use; this suite makes the obvious issues
visible first so that test can focus on what we didn't think of.
