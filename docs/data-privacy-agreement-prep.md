# Tallymetrics Data Privacy Agreement Prep

Last updated: December 12, 2026 · Tallymetrics 5.3.0

Tallymetrics may need little or no data privacy agreement, because no student data ever leaves the teacher's device. Even so, Lane ESD IT will probably want the answers below on file. This page collects them so they can be pasted into whichever form IT uses.

## What to ask IT first

- **Which agreement do you use?** Many Oregon districts use the Student Data Privacy Consortium (SDPC) National Data Privacy Agreement (NDPA) with the Oregon exhibit, through the Oregon Student Privacy Alliance. Others use their own form. Some don't require a DPA for a tool that stores nothing off the device.
- **Who signs as the "Provider"?** Tallymetrics is built and run by a staff member, not a company, and there is no vendor. Ask whether IT wants you to sign as Provider, or wants the district to adopt the app as a district tool instead (see moving hosting to a district account).
- **Does a self-hosted, on-device app need a DPA at all?** Under FERPA, a DPA governs a third party that receives student records. Tallymetrics's host (Cloudflare) serves only the app's code and never receives student data.

The sections below follow the NDPA's exhibits. The facts come from the app's source code as of the date above.

## Exhibit A: Description of services

Ready to paste:

> Tallymetrics is a web app that speech-language pathologists and special education staff use to record progress-monitoring data on students' IEP goals during sessions, to review that data in charts, written progress narratives and printable IEP progress reports, and to track IEP service minutes (which can be split between Related Service and AAC) and session attendance. It runs in the browser or as a Home Screen app on a district iPad. All student data is stored only in that browser's storage (IndexedDB and local storage) on the device where it was entered. Staff can import a caseload from a spreadsheet or an IEP at a Glance PDF; the file is read on the device and is not uploaded or kept. It is never sent to a server, a cloud service or the developer. The app has no accounts, sign-in, analytics, advertising or third-party scripts, and it works offline.
>
> The app's code is served as static files from Cloudflare (ascended-datatool.devinllewis-git.workers.dev). The host serves the code only and receives no student data. A passcode, offered when the app first opens, encrypts the data on the device (AES-256-GCM), with a recovery key shown once in case the passcode is forgotten. Each encrypted record is tied to its place in storage, so a record that is altered, moved or swapped is refused. Backups are files the teacher saves and can protect with a password (also AES-256). Exports to CSV are files the teacher saves after a warning; a de-identified CSV option leaves out names, notes and all free text, and identifies students only by the app's random record ID.

## Exhibit B: Schedule of data

The teacher enters every item below, and all of it stays on the device. The app collects nothing automatically: no device IDs, IP addresses, location or usage tracking.

| NDPA category | Data element | Collected? | Notes |
| --- | --- | --- | --- |
| Student identifiers | Student name | Yes | Whatever name the teacher types, which can be a first name or initials |
| Student identifiers | Local or state student ID number, date of birth, address, photo | No |  |
| Special education data | IEP goal text, goal type, session target, target date and baseline; IEP meeting, annual review and re-evaluation dates; required service minutes; Goal Attainment Scaling level descriptions | Yes | Typed by the teacher, or copied from goal templates |
| Special education data | Session data (trial counts, accuracy, prompt levels, rating scales, fluency counts, feeding and swallowing observations, AAC use, task analysis steps, Goal Attainment Scaling levels, counts, timings and response times for communication goals, spontaneous, emerging and prompted uses of each communication function (including uses whose function can't be told), utterance lengths for language samples, words logged for vocabulary goals, item results for item mastery lists, and tallies, counts, timings, ratings, checklist items or yes/no answers for goal types the teacher builds; service minutes worked out from session start and end times, and how they split between service types) | Yes | Recorded during sessions |
| Conduct or behavioral data | ABC (antecedent, behavior, consequence) records, behavior counts and the times behaviors occurred | Yes | Only for behavior-type goals |
| Attendance | Missed therapy sessions and the reason (student absent or unavailable, provider absent, no school), an optional note on a missed session, and the minutes of each session held | Yes | Recorded by the teacher for service-minute and session attendance tracking; not school daily attendance |
| Student work or narrative | Session notes, activity descriptions, generated progress narratives | Yes | Free text the teacher writes or edits |
| Health data | Diagnoses, medications, medical records | No | Feeding and swallowing goals can contain observations; teachers are told not to enter diagnoses |
| Parent or guardian info | Names, contact details | No |  |
| Staff data | Staff names, emails or accounts | Optional | No sign-in or accounts; data is labeled with a fixed local placeholder. The Progress Report's "Prepared by" name and the school or district name, if typed, stay on the device |
| Application technology metadata | IP address, cookies, device identifiers, analytics | No | No analytics or third-party scripts; the Content Security Policy allows only the app's own scripts. The only cookie is an interface setting (whether the sidebar is open, true or false). Student pages use plain web addresses with no student or goal ID in them, so IDs don't end up in browser history, bookmarks or server logs |
| Assessment or grades | Test scores, report-card grades | No |  |
| Enrollment, schedule, transportation, demographics | Any | No |  |

## Key terms and how Tallymetrics meets them

| DPA term | How Tallymetrics meets it |
| --- | --- |
| Data ownership | The district owns all student data. It exists only on district devices and the developer has no access to it. |
| No sale, ads or profiling | Nothing is sold, shared or used for advertising, and there are no analytics or profiles. There is nothing to sell, because no data reaches the developer. |
| Storage location | Browser storage (IndexedDB and local storage) on the device (a district iPad). The app asks the browser to keep this storage persistent. No servers, cloud databases or vendor accounts are involved. |
| Security | Passcode lock (offered when the app first opens) with AES-256-GCM encryption at rest: a random data key, wrapped by a key from PBKDF2-SHA-256 (600,000 iterations) and by a one-time 160-bit recovery key; neither the passcode nor the recovery key is stored. Auto-lock after 5–60 minutes idle (or as soon as the app is put away), and a growing lockout after repeated wrong passcodes (1 to 60 minutes). The encrypted lists include students, sessions, unsaved Data Entry work, goal templates, groups, behavior and communication function lists, and custom goal types. Since version 5.0.0 each encrypted value is bound to its place in storage (AES-GCM additional data), so a record altered, moved or copied to another student, session or list is refused as damaged; once a device's data is fully converted, unencrypted student data found in storage is refused too. Turning passcode protection off decrypts the data and stores it as plain text on the device. While the passcode is on, Reports' last choices and the open student are kept in memory only. The optional Student Access Lock PIN for Data Entry is stored only as a salted PBKDF2 hash. HTTPS only (HSTS, and plain-HTTP requests are redirected). A strict Content Security Policy allows only the app's own scripts and files, and frame-ancestors 'none' blocks framing; the build fails if the policy or security headers are missing. Password-protected backups use AES-256-GCM with a PBKDF2 key (600,000 iterations), carry a SHA-256 checksum, and an unprotected backup needs the word PLAINTEXT typed to confirm. Dependabot alerts are on for code dependencies, and npm audit reported no known vulnerabilities on 21 November 2026 (re-checked 12 December 2026). GitHub CodeQL code scanning runs on the repository, and the build workflows' third-party actions are pinned to exact versions and run with a read-only token. Imported files and backups have size limits (a backup over 50 MB is refused) and are checked as they come in (impossible dates, unknown goal types and out-of-range values are rejected or left out), and CSV exports write formula-like cells as text. A save that fails is reported and never shown as successful. An optional One Tab at a Time setting keeps Data Entry and Passcode Protection settings open in only one browser tab. The Android app keeps student data out of cloud backup and, on Android 12 and later, out of device-to-device transfer, and deletes exported files left in its share cache the next time it starts. |
| Breach notification | A breach would mean a lost or compromised device, so the district's device-loss procedure applies. With the passcode on, data on a lost device stays encrypted. The developer would report any vulnerability found in the app's code to IT within 72 hours. |
| Return or deletion at end of term | Settings → Delete Data offers an end-of-year clean-up (delete selected students and their sessions) and Delete All Data on This Device. Removing the Home Screen app or clearing Safari website data also removes everything. |
| Subprocessors | Cloudflare (hosting of static code only), GitHub (source code and automated checks only) and Netlify (preview copies of proposed code changes only). None of them receives student data. |
| Oregon OSPIPA (ORS 336.184) | No targeted advertising, no profile building beyond the school purpose, no sale, and no disclosure. The data is used only for the school purpose of tracking IEP progress. |
| FERPA | The data is part of the education record kept by district staff on district devices. No third party receives it, so the school-official exception isn't needed for a vendor. |
| COPPA | Students never use the app and no data is collected from children. Staff enter it. |

## Exhibits D, E and F

- **Exhibit D (Directive for disposition of data):** the district can direct deletion at any time, and the teacher carries it out with Settings → Delete Data → Delete All Data on each device. The developer holds no copy, so the certification is short: "No student data was transferred to or retained by the Provider."
- **Exhibit E (General offer of terms):** offering the same terms to other districts only matters if other districts adopt the app. Leave it unsigned for now.
- **Exhibit F (Data security requirements):** the NDPA asks the Provider to name a cybersecurity framework. The closest honest answer is "NIST Cybersecurity Framework, applied to a static, client-only app", with the controls listed in the Security row above. There are no servers to audit. Add the in-app Privacy page and the IT Overview doc as supporting material.

## Next steps

- [ ] Email IT: ask which DPA form they use (or whether one is needed) and who should sign as Provider.
- [ ] Send them the IT Overview, this page, the Accessibility Conformance Report and the link to the in-app Privacy page (Settings → Privacy).
- [ ] If they use the SDPC NDPA: paste Exhibit A and fill Exhibit B from the tables above.
- [ ] Ask whether they want hosting moved to a district Cloudflare or GitHub account before signing.
- [ ] If IT approves a specific version, deploy it to the pinned pilot address (docs/pilot-build.md in the repository) so the pilot iPad stays on that version.
- [ ] Turn on passcode protection on every iPad that holds real student data.
