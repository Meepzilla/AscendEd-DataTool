# Tallymetrics — IT Overview

Last updated: December 12, 2026 · Tallymetrics 5.3.0

## Summary

Tallymetrics keeps all student data on the teacher's own device: there is no server, database, user account, analytics or AI service, so no student data is sent to the developer or any third party.

- **What it is:** a web app for speech-language and special-education staff to record session data on IEP-style goals, track service minutes and attendance, import a caseload from IEP files, and print IEP progress reports. It runs offline as an iPad Home Screen app.
- **Where data lives:** in the browser storage (IndexedDB) of the device it is used on. The website only delivers the app's code.
- **Protection:** passcode encryption of student data (AES-256, offered when the app first opens) with a one-time recovery key, tamper-evident storage (a record that is altered or moved is refused), automatic lock, password-protected backups, and a strict script policy so only the app's own code can run.
- **Teacher controls:** backup and restore, CSV export with a privacy warning, end-of-year deletion of students who have left, "delete all data on this device", and an in-app Privacy Notice.
- **Accessibility:** self-assessed against WCAG 2.1 AA, with partial support only on the Reports charts; four contrast and keyboard issues found on 30 November 2026 are fixed in version 4.6.1. See the VPAT linked in Accessibility.
- **Open items for IT:** hosting under a district account, Android release signing, confirming accessibility on a district iPad, and whether a data privacy agreement is needed (see the last section).

## What the app does and who uses it

Tallymetrics is used by an individual clinician or teacher to collect progress-monitoring data during sessions with students on their caseload. Students do not log in or use their own accounts.

- **Goals:** a library of 903 goal templates across 28 built-in goal types (articulation, language, fluency, AAC, behavior, communication measured by counts, minutes, response time or opportunities, Goal Attainment Scaling, language samples (MLU), item mastery lists, vocabulary growth and others) that staff assign to students and adjust per student. Every built-in goal has a full goal statement in the same form, and a goal's text follows its target, mastery criteria and target date as they are changed. Built-in goals can be hidden, or deleted and later restored. A caseload can be imported from a spreadsheet or an IEP at a Glance PDF: the file is read on the device and not kept, and only the names, IEP dates, service minutes and goals the teacher confirms are saved. Staff can also build their own goal types from ten measures (correct/incorrect, a counter, a timer, a rating scale, a checklist, yes/no, prompt levels, a trial grid, response time or utterance length); a custom type holds only its name, labels, target and chart choices, never student information. Custom types can be exported to a file and imported on another device; the file holds only those definitions.
- **Data entry:** quick tallies during a session (correct/incorrect trials, prompt levels, behavior counts, durations, ABC incidents, attainment levels) for any number of students side by side. The bottom bar has an Add Student button and arrows to scroll between students. There is an optional Student Access Lock for when a student uses the iPad. Saved groups (a class or small group) load several students at once, a missed session can be recorded with its reason, service minutes can be split between Related Service and AAC, and a student's goals can be edited without leaving the screen. Remove All clears every student at once, after asking (and naming anyone with unsaved entries). Communication Functions goals tally spontaneous, emerging and prompted uses of each function, from a list staff can edit in Settings, plus an Unknown row for communication whose function can't be told, which never counts toward the goal. Only spontaneous uses count unless a goal is set to count emerging forms too. Taps made while a save is running are kept, and a save that fails (for example when storage is full) is reported with the entries put back.
- **Reports:** charts per goal with target and aim lines, a plain-language progress narrative, and a printable IEP progress report (headed with the school or district name, optional service minutes), all made from the data on the device. For Goal Attainment Scaling goals, a T-score line graph combines a student's GAS goals over time. The Reports page has five tabs (Goal Progress, Prompting & Support, Trials & Outcomes, Attendance, Notes), quick date ranges (last 30 days, last 9 weeks, school year), and the student's IEP meeting, annual review and re-evaluation dates, flagged when overdue or due within 30 days. Goal Progress opens with an At a glance table of every goal's status, latest value, target and trend; each goal's chart can be shown as a line, bars or a table of exact figures, per session, by week or by month. Attendance shows sessions held and missed by month and reason, a calendar of each day, and minutes. Notes lists every session's General Notes and goal notes in the date range, with search and Copy notes. The Sessions page lists each session with its length in minutes. A session saved before a goal's type was changed keeps its old type and can be re-entered in the new type from Edit Session. Each student's profile shows IEP dates, service minutes delivered against the IEP, and attendance.
- **Dashboard:** buttons that start a session with a saved group, a reminder of unsaved entries, IEP reviews due within 60 days, and students who still need service minutes this week or month. Each student's profile has a View Report button for that student's charts and progress report.
- **Platforms:** an iPad Home Screen web app (main use), any modern browser, and an optional Android app built from the same code. The menu bar can sit at the top or bottom of the screen (Settings → Interface). An optional One Tab at a Time setting (Settings → Interface, off by default, saved on that device only) keeps Data Entry and the passcode settings open in only one browser tab; a second tab shows a notice with a Use this tab instead button.

## Where student data lives

Student data is created, stored and read only on the device; the website's one job is to deliver the app's code, and it receives nothing back.

*(Diagram in the online version: where student data lives · one device, no server.)*

There is no server-side database, login, analytics, advertising or AI service. The only copies that leave the app are backup and CSV files the teacher saves on purpose. Students, goal templates and sessions are kept in the browser's IndexedDB database (one record per row) and smaller items in local storage; the app asks the browser for persistent storage so the device doesn't clear it when space runs low. Student and goal IDs are kept out of web addresses, so they don't end up in browser history, bookmarks or server logs; the open student is handed over on the device instead.

## What data is stored

The app stores only what staff type or tap in; it collects nothing automatically about students or the device.

| Data | Examples | Student data? | Encrypted with passcode protection |
| --- | --- | --- | --- |
| Students | Name as entered by staff; assigned goals with targets, target dates, baselines and (for GAS goals) level descriptions; IEP dates and required service minutes | Yes | Yes |
| Sessions | Date, start/end time, activity, notes, tallies, timings, behavior times and attainment levels per goal; service minutes split by type; missed sessions with their reason (for attendance); words logged for vocabulary goals, utterance lengths for language samples and item results for item mastery goals | Yes | Yes |
| Unsaved Data Entry work | Entries in progress before Save | Yes | Yes |
| Goal templates | Goal names and goal text (no student information) | No | Yes |
| Settings | Display size, the One Tab at a Time choice, color theme, menu position, sidebar, behavior lists, school year dates, school or district name, last backup time, saved student groups (a group name and internal IDs, no student names); on Reports, the student, date range and goal last chosen, each goal's interval recording setup and the student whose profile is open (internal IDs and dates, no names or session data); custom goal types and the edited communication functions list (names, labels and targets, no student information) | No | Groups, behavior lists, the communication functions list and custom goal types: yes. The Reports choices, interval setups and open student are kept in memory only (not saved) while passcode protection is on. Display settings: no |

**Not collected:** student logins, email addresses, birth dates, ID numbers, photos or location, and no analytics or tracking. The only cookie is one the interface sets to remember whether the sidebar is open; it holds only true or false. Staff should avoid typing other identifiers (for example ID numbers or diagnoses) into free-text notes unless district practice allows it.

## Security controls

The main protection is that student data never leaves the device; the controls below protect it on the device and keep the app's code trustworthy.

| Control | What it does |
| --- | --- |
| Passcode protection (Settings) | Encrypts students, sessions, unsaved entries, goal templates, student groups, behavior lists, the communication functions list and custom goal types with AES-256-GCM, including data saved before it was turned on. A random data key encrypts the data and is itself wrapped by a key derived from a passcode of at least 6 characters (PBKDF2-SHA-256, 600,000 rounds, random salt); the passcode itself is never stored. While it is on, the student and goals last picked on Reports and the interval setups and the open student are kept in memory only, never saved. Since version 5.0.0 each encrypted value is bound to its place in storage (AES-GCM additional data: the storage key, or the database table and record ID), so a record that is moved, copied or altered no longer opens; it is reported as damaged, left as stored and never saved over. Once all older data is converted, the device is sealed: unencrypted student data found in storage is refused, and versions before 5.0.0 can't unlock it. |
| App lock | With passcode protection on, the app opens to a lock screen and locks again after 5 to 60 minutes without use (default 15) or with the Lock button. When the passcode is set, the app shows a recovery key once (160 random bits); it unlocks the app and sets a new passcode if the passcode is forgotten. Without either, the data can only be erased and restored from a backup. The passcode can't be turned off while any saved list is unreadable, so the key is never removed from data that still needs it. Wrong passcodes or recovery keys lock the screen for a growing time: 1 minute after the 5th wrong try in a row, then 5, 15 and 60 minutes (separate counts for the passcode, the recovery key and the Access PIN). Turning protection on or erasing the data in one tab reaches every other open tab at once; Lock Now locks the tab it is used in. While one tab turns protection on or off, saves from every open tab wait their turn (the browser's Web Locks), so none is lost or left unreadable; a tab still holding an old key after the passcode is set up again locks and asks for the new one. An interrupted attempt to turn protection off leaves the data readable and can simply be tried again. If the passcode settings stored on the device are damaged, unlocking says so straight away (pointing to Forgot passcode?) instead of hanging, and the key-strength setting read from them is capped. |
| Student Access Lock | A separate 4 to 8 digit PIN that stops a student from changing data or settings on the Data Entry screen. The PIN is stored only as a salted hash (PBKDF2-SHA-256, 100,000 rounds), and older weaker formats are rejected. It is a classroom convenience, not a security boundary: reloading the page ends it, and the passcode lock protects the data. A damaged PIN setting fails clearly instead of hanging. |
| One Tab at a Time (optional) | Off by default (Settings → Interface). When on, Data Entry and the passcode settings stay open in only one browser tab, held with the browser's Web Locks (a timed lease where those aren't available), so two tabs can't save the same work twice or make conflicting passcode changes. A second tab shows a notice with Use this tab instead. |
| Script policy (Content Security Policy) | Every page allows only the app's own scripts, identified by hash; injected or third-party scripts are blocked. The page may only connect to its own site, load pictures, fonts and other content only from the app itself (plus images and fonts drawn on the device as data: and blob:), and send forms only back to the app; plugins are off. Each page carries the policy in a meta tag that lists its own inline scripts by SHA-256 hash, with no 'unsafe-inline' or 'unsafe-eval' for scripts; the hosting headers add frame-ancestors, connect-src, object-src and base-uri. A check at the end of every build fails it if a page lacks the policy, an inline script isn't covered by a hash (however its tags are written), the Cloudflare and Netlify headers differ from the required set, the HTTPS redirect doesn't run first, or the Android backup exclusions are missing. Only this static build is supported for hosting: a server deployment would not get the script policy. |
| Import and export limits | Imported files are limited to 10 MB. A spreadsheet is refused if it expands past 100 MB once unzipped, and only its first 10,000 rows and 1,000 columns are read. A backup is limited to 50 MB, and its password key-strength setting is capped, so a crafted backup can't make the app work for minutes. CSV exports write formula-like cells as text, so a spreadsheet won't run them as formulas. A spreadsheet whose declared sizes exceed the limits is refused before it is unpacked. Data in a backup or import is checked as it comes in: impossible dates, unknown goal types and out-of-range values are rejected or left out, and the app lists what was left out. |
| Reliable saving | A change that can't be saved (for example when storage is full) is reported and stays on screen to try again; the app never says it was saved. A restore from a backup is read back after it is written and undone if it didn't land. Record IDs come from the browser's cryptographic random generator. |
| Security headers | Cannot be embedded in other sites (frame-ancestors none, X-Frame-Options DENY), no referrer sent, no MIME sniffing, kept out of search engines, HTTPS enforced (HSTS, and every plain-HTTP request on port 80 redirected with a 301 to HTTPS by a small Cloudflare Worker that runs first; Cloudflare keeps port 80 open on all sites, so a redirect is the strongest option there), and camera, microphone, location, payment, USB and motion sensors switched off (Permissions-Policy). |
| No AI or third-party services | All AI code was removed; the app loads no external scripts, fonts or analytics. The PDF reader used for importing (pdf.js) and the app's font are bundled with the app and load from its own site. Progress narratives are written on the device from fixed sentence patterns. |
| Dependency updates | GitHub Dependabot proposes monthly library updates and immediate security fixes, each reviewed and built before release. The app runs on the latest framework releases (Next.js 15.5.29, React 19), and npm audit reported no known vulnerabilities on 12 December 2026. Version 5.0.1 updated a file-unpacking library used only to build the Android app. The build removes the framework's version number from the published files (CWE-200) and fails if it reappears. |
| Android app | The app asks for one permission, internet access (to load its own files), and none for the camera, microphone, location, contacts or storage. Cloud backups of app data are turned off (allowBackup=false). On Android 12 and later, data extraction rules also keep the data out of device-to-device transfer. The app ID (io.github.meepzilla.ascended, kept from the app's former name because changing it would make Android treat updates as a separate app) names no district, and each build checks the Gradle wrapper against Gradle's published checksums. Files shared from the app (for example to Drive or Gmail) are removed from its cache when the app next starts. |

Device-level controls (device passcode, managed iPads, remote wipe) remain the district's and complement these.

## Backups, exports and deletion

The teacher controls every copy of the data: backups and exports are files they save, and retention is set by when they delete records.

- **Backups:** Back Up Now saves one file with all the app's data and settings (students, goals, sessions, templates, groups, behavior and communication function lists, custom goal types). It asks for a password of at least 6 characters, typed twice, and encrypts the file with it (PBKDF2-SHA-256 at 600,000 rounds, AES-256-GCM); saving without a password needs a box ticked and the word PLAINTEXT typed. A checksum inside the file is checked on restore, files over 50 MB and backups from a newer version of the app are refused, and anything damaged is left out and listed. Restoring asks for the password, then adds to or replaces the data on the device; the result is read back, and if it didn't land the device is put back as it was. A dashboard reminder appears when the last backup is more than a week old.
- **CSV export:** one student's sessions, for spreadsheets. It cannot be password-protected, so a warning appears first: the file holds student data in plain text. A de-identified option leaves out names, notes, activities and all free text, keeping only internal IDs, dates, times, minutes, attendance and the numbers recorded. A CSV in the same format can be imported again (sessions already on the device are skipped).
- **End-of-year clean-up:** select students who have left (or all archived students) and delete them with all their sessions.
- **Delete all data on this device:** removes everything the app stored on the device, including passcode protection (confirmed by typing DELETE).
- **Where files go:** wherever staff save them (Files, a district drive). The district's rules for storing student records apply to these files.

## Hosting, updates and maintenance

The app is a set of static files (HTML, JavaScript, CSS) with no server code, so it can be hosted on any static web host, including a district one.

- **Current hosting:** Cloudflare (static assets) at tallymetrics.devinllewis-git.workers.dev, under the developer's personal Cloudflare account. A small Cloudflare Worker runs first on every request and redirects plain HTTP to HTTPS. Netlify builds a preview copy of each proposed change (not for Dependabot updates). For a district pilot, a separate Worker (ascended-pilot, the app's former name, kept so the pilot address doesn't change) at its own address serves one approved version: the commit is tagged (for example pilot-v4.8.2) and deployed by hand, so the pilot device gets no update until the district approves the next one. The steps are in docs/pilot-build.md.
- **Source code:** in a GitHub repository (Meepzilla/Tallymetrics). Every change goes through a pull request. Automated checks run on each one: GitHub CodeQL security scanning, type checking, code linting, 1,300 unit tests in 130 files (covering encryption, tamper detection and passcode recovery, saving across open tabs and the One Tab at a Time setting, storage, the hosting setup and HTTPS redirect, backups, session merging, reports, attendance, GAS T-scores, service minutes, goal text, student import, the dashboard, custom goal types and how updates are applied) and the full static build with its security check (the Checks workflow, on every pull request and every push to master; the Android workflow also builds the app). A change is released only after it passes. The build workflows use third-party actions pinned to exact versions and run with a read-only token, and checks on proposed changes never have access to the Android signing key.
- **Releases:** merging a change rebuilds and publishes the site automatically. Installed copies download the new version in the background. It starts by itself while the lock screen is showing (or, without a passcode, when the app is reopened), never in the middle of a session or over an open dialog, a half-typed form or unsaved Progress Report choices, and only when no other Tallymetrics tab is open; otherwise an "App updated" notice offers Reload, and Update all tabs when other tabs are open. Data on the device is kept. Safari and the Home Screen app each update separately. The version number (5.3.0 on 12 December 2026) is shown in Settings and What's New, which lists every release.
- **Offline:** a service worker stores the app's files on the device, so it works without internet after the first visit.
- **Maintenance:** currently maintained by the developer. The district may want its own copy of the code and hosting access (see Open items).

## Deploying to district iPads

On iPad the app is installed as a Home Screen web app; no App Store listing or profile is needed.

1. **By hand:** open the app's address in Safari, tap Share, then Add to Home Screen.
2. **Managed iPads:** push a Web Clip with the app's address through the district's device management, set to open full-screen.
3. **First use:** the app asks the teacher to set a passcode and shows a recovery key to keep somewhere safe. On a device that already holds student data it asks for a password-protected backup first.

Recommended device settings: a device passcode, district device management with remote wipe, and the district's policy on device backups (data stored by the web app is part of the iPad's local data).

**Android (optional):** an Android app is built from the same code. No signing key is kept in the source code: an installable APK is published only when it is signed with the private release key held in GitHub secrets, and a release build without that key fails. Until the release key is created and stored (see Open items), no APK is published. Devices with an APK from before 7 November 2026 (signed with a development key that was in the source code) need a one-time move: back up, uninstall, install the release APK, restore.

## Accessibility

Tallymetrics supports WCAG 2.1 Level A and AA, with partial support on three criteria that involve the Reports charts. The full self-assessment is in the [Accessibility Conformance Report (VPAT 2.5)](https://claude.ai/artifact/DxZYxZ8dHs6EhENZ6t8oc7). An automated axe-core scan of every page and the main dialogs, re-run on 7 November 2026 on 29 views (every page, the Goal Attainment Scaling reports in all four color themes, and the new import, goal editor and calendar dialogs), reports no violations (apart from one false positive while a notification is showing, explained in the VPAT), and keyboard use, reflow at 320 px and text spacing were also checked. A follow-up scan on 16 November 2026 covered the features added since: the reorganized Reports page (At a glance table, Attendance chart and calendar) in all four color themes, Data Entry with the new communication goal types, Help, the changelog and the Progress Report. It found white day numbers on two attendance calendar colors below 4.5:1 contrast; the fix was released on 16 November 2026, and the fixed build had no other violations except one not yet checked by keyboard: with Data Entry's student picker list open, axe reports aria-hidden-focus on the page behind it.

A third scan on 21 November 2026 covered the features added since, and found no violations: the Sessions page with its Minutes column, the Custom Goal Types card and the goal type builder with each of its six measures (all in the four color themes), Help with its 25 goal type screenshots (each with alt text) and the enlarged view, Data Entry, Reports and the changelog.

A fourth scan on 30 November 2026 (version 4.6.0) covered every page in all four color themes, 68 views in all, including the Reports tabs and their Line, Bars and Table views, the Communication Functions buttons and the new goal types. 52 views had no violations. It found four issues, all fixed in version 4.6.1 (PR #238); the same views re-scanned on the fixed build had no violations in any theme:

| Issue | Where | Themes |
| --- | --- | --- |
| Text contrast 3.48:1 (needs 4.5:1) on the Reports tabs not selected and the Line, Bars and Table buttons | Reports | Dark |
| The scrolling table in a goal's Table view can't be reached with the keyboard | Reports | All four |
| White marks on filled correct (green) and approximate (yellow) trial squares, 2.27:1 and 1.91:1 | Data Entry | Light, Pastel |
| Release count badges and some What's New labels, 3.94:1 and 4.47:1 | What's New | Light |

- **In place:**
  - every page has its own title and a main heading
  - a "Skip to main content" link
  - every button, dropdown and field has a name that screen readers announce
  - progress bars report their value
  - contrast meets AA in all four color themes (Dark, Light, High Contrast, Pastel), with a visible focus ring
  - full keyboard use, and a setting to turn off Data Entry's single-key shortcuts for speech-input or switch users
  - adjustable display size, a menu bar at the top or bottom, and buttons sized for touch (date picker days and month arrows are 44 points on touch screens)
- **Partial:** the Reports charts have no text alternative and tell series apart by color, and their tooltips can't be dismissed with Escape. The same data is available as text on the Sessions page, in the narrative, in the At a glance table on Reports and in the CSV export; each attendance calendar day also reads out what happened that day and is marked ✓ or ✕ as well as by color.
- **To confirm on a district iPad:** pinch zoom in the Home Screen app, and a VoiceOver walkthrough by accessibility staff.

## Privacy and compliance notes

Because no one but the staff member using the device receives student data, there is no vendor holding education records; the records stay with district staff, on district devices. The district should confirm how this fits its own FERPA and Oregon Student Information Protection Act (OSIPA) practices; this document is not legal advice.

Staff can read an in-app **Privacy Notice** (Settings → Privacy Notice, or the footer link). It says what the app stores and doesn't store, where the data is kept, who can see it, how it is used under FERPA and ORS 336.184, how to delete it, and what to do if a device is lost. Answers ready to paste into the SDPC National DPA (Exhibits A, B, D, E and F) are in [Data Privacy Agreement Prep](https://claude.ai/artifact/4vVkAMif1bmgdEReDn5dJf).

Suggested district guidance for staff:

- Use the app only on district-managed devices with a device passcode.
- Turn on Passcode Protection and keep the passcode in a password manager.
- Protect every backup with a password and save it only to district-approved storage.
- Treat CSV exports as plain-text student records: approved storage only, no unencrypted email, deleted when no longer needed.
- At the end of each year, delete students who have left, after any records the district must keep are saved.

## Open items and questions for IT

The app is ready for review; these decisions belong to the district.

- [ ] Hosting: keep the current Cloudflare site, or move it to a district account or web address?
- [ ] Ownership and support: who maintains the app if the developer is unavailable? Should the district hold a copy of the code and hosting access?
- [ ] Data privacy agreement: is one required when no vendor receives student data? If so, which form (the SDPC NDPA with the Oregon exhibit, or the district's own), and who signs as Provider? Draft answers are in Data Privacy Agreement Prep.
- [ ] Accessibility: the WCAG 2.1 AA review is done and the VPAT is drafted. Confirm pinch zoom and VoiceOver on a district iPad (including the goal type builder), and decide whether the chart limitations need fixing before rollout. Features added since 4.6.1 (the Notes tab and IEP dates on Reports, the Unknown communication function, the One Tab at a Time notice, re-entering a session in a new goal type) have not yet had an automated scan.
- [ ] Android: create the release signing key and add its four GitHub secrets (steps in the README) if Android devices will be used; until then no APK is published.
- [ ] Device policy: confirm managed-iPad settings, device backups and remote wipe for devices running the app.
- [ ] Approval checklist: share the district's software review checklist so any remaining items can be addressed.
