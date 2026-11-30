# Security Policy

## Supported versions

The live app at https://ascended-datatool.devinllewis-git.workers.dev (built from `master`) and the latest Android APK from the repository's Actions tab are supported. Older builds are not: update to the latest and check whether the problem is still there before reporting it.

## Reporting a vulnerability

Email devinllewis+git@pm.me with a description of the problem, the steps to reproduce it, and the version or date of the build you tested. Include screenshots or a short recording if they help.

Do not include real student data in a report. Use invented names and example goals.

Do not disclose the problem publicly until it is fixed. I will acknowledge your report, confirm the issue, and let you know when a fix is out. If you want credit for the report, say so and I will name you in the changelog.

## Scope

The web app and the Android app are in scope, including the passcode and PIN protection, encrypted storage, backups, imports and exports, and the build and hosting setup.

## What the app does with your data

The app runs entirely on the device. There is no account and no server, and student data is never sent anywhere. A vulnerability report never needs to include student data, and one that does will be deleted.

## Security practices

- Passcode protection encrypts student data, goal templates, groups, behavior and communication function lists and custom goal types with AES-256-GCM. A random data key is wrapped by a key derived from the passcode (PBKDF2-SHA-256, 600,000 rounds) and by a one-time 160-bit recovery key; neither the passcode nor the recovery key is stored.
- Repeated wrong passcodes, recovery keys or Access PINs lock the screen for a growing time (1, 5, 15, then 60 minutes from the 5th wrong try in a row), with a separate count for each. The Access PIN is stored only as a salted PBKDF2 hash.
- Password-protected backups use AES-256-GCM with a PBKDF2 key (600,000 rounds) and carry a SHA-256 checksum that is checked on restore. Saving an unprotected backup needs a box ticked and the word PLAINTEXT typed. A restore is read back after it is written and undone if it did not land.
- The app makes no network requests except for its own files: the Content Security Policy limits connections to its own site, and it has no analytics, tracking, AI or third-party services. The only cookie is an interface setting (whether the sidebar is open).
- Dependencies are updated monthly through Dependabot, with security fixes applied as soon as they arrive.
- CodeQL code scanning runs on the repository.
- The static build adds a strict Content Security Policy (only the app's own files and scripts, no pictures, fonts or other content from other sites, forms sent only to the app) and security headers, and the build fails if any of them is missing.
- The Android app asks only for internet permission (to load its own files) and keeps student data out of Android's cloud backup and, on Android 12 and later, out of phone-to-phone transfer.
- Imported files are size-checked before they are opened, including the unpacked and declared sizes of an Excel workbook; a backup over 50 MB is refused. Imported and restored data is checked where it comes in: impossible dates, unknown goal types and out-of-range values are rejected or left out, and the app says what was left out.
- Damaged passcode or PIN settings make unlocking fail straight away with a clear message, and the key-strength setting is capped, so a tampered setting can't freeze the app.
- Saves that fail (for example, when storage is full) are reported and the entries are kept; the app never reports a failed save as successful.
- Record IDs come from the browser's cryptographic random number generator.
- The GitHub Actions workflows run with a read-only token.
- The Android release APK is signed with a private release key kept in the repository's secrets. No signing key is kept in the repository.
