# Tallymetrics Accessibility Conformance Report

**Last updated: December 12, 2026 · Tallymetrics 5.3.1.** This update re-checked the focus and button name fixes in 5.3.1, after the 5.3.0 re-check of the changes made since version 4.6.1; the Evaluation methods list says what was re-checked and how. The earlier evaluation notes are kept as they were.

Tallymetrics supports WCAG 2.1 Level A and AA, except for partial support on three criteria involving the Reports charts (1.1.1, 1.4.1 and 1.4.13). This report uses the ITI VPAT 2.5 format (WCAG edition).

## Report information

| Item | Detail |
| --- | --- |
| Product | Tallymetrics (web app and iPad Home Screen app) |
| Version | Version 5.3.0, re-checked on 12 December 2026 for the changes made since 4.6.1 (a targeted re-check, not a full re-test). Version 4.6.1 (PR #238) was re-tested on 30 November 2026: a full re-test of version 4.6.0 and of the 4.6.1 fixes (Next.js 15.5.29). Earlier re-tests on the 21 November 2026 build (the screens added since 16 November); earlier re-tests on the 16 November 2026 build (PR #171, with the attendance calendar color fix; earlier re-test on the 7 November 2026 build, PR #131: Next.js 15.5 and React 19); first assessed on the 31 October 2026 build, including PR #52 (accessibility fixes) |
| Report date | 12 December 2026 (first issued 31 October 2026; updated 1, 7, 16, 21 and 30 November 2026) |
| Description | A progress-monitoring tool that speech-language pathologists and special education staff use to record IEP goal data during sessions and review it in charts and reports. It is used by staff only, and student data stays on the device. |
| Contact | The developer of Tallymetrics |
| Platforms evaluated | Chromium (desktop and iPad viewport sizes), Safari on iPadOS (the main use), and phone viewport sizes |

**Evaluation methods**

- An automated scan with axe-core 4.10 (rule tags wcag2a, wcag2aa, wcag21a, wcag21aa) covered:
  - all 10 pages: Dashboard, Data Entry, Sessions, Reports, Students, Student profile, Goals, Changelog, Settings, Help and Privacy
  - Data Entry with four goal types
  - the Add Student, Backup, Add Template and Session dialogs
- Before the fixes, the scan found 9 rule failures. After them it found none.
- Re-test on 1 November 2026, on the current build: the same scan of every page and dialog found no violations. The screens added since were also scanned with no violations: the student profile Overview (IEP dates, service minutes, attendance) with its labelled goal buttons, the Edit Goal dialog with Fill in the Blanks, the Edit IEP Details dialog, the Edit Student dialog opened from Data Entry, and the printable Progress Report. A later re-test that day (build of PR #94) scanned the newest screens at iPad and phone sizes: the Dashboard's Today's Work, Due Soon and Service Minutes sections (the Service Minutes list scrolls and can be reached by keyboard), the student profile's View Report button, the Student Groups window, Data Entry's Remove All button and its confirmation, the Edit Session window with its date calendar open, and the Dashboard with the menu bar at the bottom. All had no violations, except that while a notification is showing axe reports aria-hidden-focus on two hidden focus helpers of the notification area. These pass keyboard focus into the notification: in 240 Tab and Shift+Tab presses, focus never rested on them and reached the notification as expected, so this is a false positive.
- Re-test on 7 November 2026, on the build with Next.js 15.5 and React 19, with axe-core 4.10.2 and the same rule tags: 29 views, none with violations. They were every page in the default Dark theme (Dashboard, Data Entry, Sessions, Reports, Progress Report, Students, Student profile, Goals, Goal bank, Settings, Help, Privacy, What's New); the Reports page with its Goal Attainment Scaling section (T-score line graph, GAS summary table, attainment-level distribution, and each GAS goal's chart with its level key), Settings, Goals and the student profile in each of the Light, High Contrast and Pastel themes; and four screens added since 1 November: Edit Goal for a GAS goal with its list of changes, the date range calendar (react-day-picker 9), Import Session Data with a file loaded, and the Import Students review after reading an IEP at a Glance PDF.
- Re-test on 16 November 2026, with axe-core and the same rule tags, covering the screens added since 7 November: the reorganized Reports page (the At a glance goal table, each goal's chart, the All Goals Combined charts opened, and the Attendance card with its month chart and calendar, including earlier months) in all four color themes; Data Entry with the four new communication goal types; Help; What's New; and the Progress Report. It found one failure: white day numbers on the attendance calendar's green (held) and amber (student unavailable) days at 3.3:1 and 3.2:1. Both colors were darkened to 5.0:1 in a fix released the same day (PR #171). The scan of the fixed build, with Data Entry showing a goal of each of the four communication types, found no violations, except one state not yet checked by keyboard: with Data Entry's student picker list open, axe reports aria-hidden-focus on the page behind it, the same pattern as the notification area noted above.
- Re-test on 21 November 2026, with axe-core 4.10.2 and the same rule tags, covering the screens added since 16 November. None had violations. In all four color themes: the Sessions page with its new Minutes column, the Custom Goal Types card in Settings, and the goal type builder window with each of its six measures (correct/incorrect, counter, timer, rating scale, checklist, yes/no) and its live preview. In the Dark theme: Help with the 25 goal type screenshots (each has alt text) and the enlarged screenshot view, Data Entry, Reports and What's New. Not yet scanned: the Spontaneous, Emerging and Prompted buttons on Communication Functions goals and the new Communication Functions charts, because the test data had no goal of that type; they use the same button and chart components as the scanned goal types.
- Re-test on 30 November 2026, on version 4.6.0, with axe-core 4.10.2 and the same rule tags: every page in all four color themes, 68 views. They included the Reports page's four tabs (Goal Progress, Prompting & Support, Trials & Outcomes, Attendance) and a goal's Line, Bars and Table views per session and by week; Data Entry with Communication Functions, Language Sample, Item Mastery and custom goal types; the Progress Report; What's New; and the Privacy Notice. 52 views had no violations. Four issues were found and fixed in version 4.6.1:
  - Dark theme: the Reports tabs not selected and the Line, Bars and Table buttons had text at 3.48:1 (1.4.3); now 6.12:1.
  - All themes: the scrolling table in a goal's Table view could not be reached with the keyboard (2.1.1); it is now a focusable, labelled region.
  - Light and Pastel themes: white text on the trial grid's Correct (green) and Approx. (yellow) buttons at 2.27:1 and 1.91:1 (1.4.3); now 5.02:1 and 13.71:1.
  - Light theme: What's New filter counts and Fixed labels at 3.94:1 and 4.47:1 (1.4.3); both now pass.

  The same views re-scanned on the fixed build had no violations in any theme.
- Re-check on 12 December 2026, on version 5.3.0, of the changes made since 4.6.1. This was a targeted re-check, not a full re-test: screens not listed here were not re-scanned. Method: the static build (`npm run build:static`) served locally, Chromium driven by Playwright at 1180 × 820 px (and 320 px for reflow), test data for one student entered through local storage, axe-core 4.14.0 (the version now installed; earlier re-tests used 4.10.2) with the same rule tags, keyboard checks with Tab, Shift+Tab, Enter, Space and Escape, and a review of the changed code.
  - IEP dates on Analysis & Reports (5.2.0): no violations in all four color themes. The dates are a labeled region, the badges say "Overdue by 5 days" or "In 12 days" in words, and there is no horizontal scrolling at 320 px.
  - Edit Session's note for a goal whose type changed, with Re-enter as and Keep the … data (5.3.0): no violations in all four themes, before and after Re-enter. Both buttons are reached with Tab and work with Enter; after either, focus moves to the dialog itself (see 2.4.3).
  - One Tab at a Time (5.1.0): the Settings switch is labeled and toggles with Space. With it on, a second tab on Data Entry or Settings shows the "… is open in another tab" notice with Use this tab instead; no violations in all four themes. While blocked, Data Entry has no level-1 heading, and after Use this tab instead focus goes to the page body.
  - Data Entry (Dark theme): no violations, and Reset Time to Before now comes before Reset Time to Now (5.3.0) in the page order.
  - Reports tabs, including the Notes tab added in 4.8.0 (Dark theme): the Notes tab had no violations. The number tiles on the Goal Progress, Prompting & Support, Trials & Outcomes and Attendance tabs failed the rule label-content-name-mismatch (2.5.3), as did the Behavior Frequency tally button in Edit Session.
  - Dialogs: closing with Escape left focus on the page body for every dialog tried (see 2.4.3).
  - Code review only, not tested: the keyboard shortcut fixes for non-US layouts (5.0.3 to 5.0.6), 44 px date picker days on touch screens (4.8.1), and the passcode screens, which have no visible changes since 4.6.1 (an open tab now locks when protection is set up again in another tab).
  - Not re-checked: VoiceOver on iPad, the Unknown function chart (4.9.0), the Count emerging forms switch (4.7.0), Help, What's New, the Progress Report and the student profile.
- Re-check for 5.3.1 on 12 December 2026, of the fixes for 2.4.3 and 2.5.3. Method as for 5.3.0: the static build served locally, Chromium driven by Playwright at 1180 × 820 px, test data entered through local storage, and axe-core 4.14.0 run with the rule label-content-name-mismatch. The rule flagged test buttons given the old names, so it was running.
  - Focus return, opening each dialog with Enter and closing it with Escape: Edit Session, View Details and Delete Session, Add Student (Dashboard, Data Entry, and Data Entry with no students), Add New Template and Back Up Now returned focus to the opening button. Back Up Now also did after Cancel.
  - Re-enter as and Keep the … data in Edit Session move focus to the button that replaces them. After Use this tab instead on Data Entry, focus goes to the main content.
  - Label in name: no violations on the five Reports tabs (18 number tiles), in the Edit Session dialog or on Data Entry, including the Behavior Frequency tally button in both places and the Add Student button on the Data Entry bottom bar.
  - Not checked in a browser: the Restore password, Student Access Lock PIN and student group name dialogs. They use the same shared dialog and focus their first field as they open, like Back Up Now.
  - The release's unit tests cover focus return for dialogs, for a dialog with a field that takes focus as it opens, and for alert dialogs, and both new names. The full suite (1,142 tests) passes.
- Manual checks:
  - keyboard-only operation and focus order
  - visible focus
  - skip link
  - page titles and headings
  - reflow at 320 CSS px
  - text resize through the Display Size setting and pinch zoom
  - review of color-only information and time limits

## Standards and terms

The report covers [WCAG 2.1](https://www.w3.org/TR/WCAG21/) Level A and Level AA. These are the levels referenced by Section 508 and by the 2024 ADA Title II rule for state and local governments, including school districts.

| Term | Meaning |
| --- | --- |
| Supports | The functionality meets the criterion without known defects. |
| Partially Supports | Some functionality doesn't meet the criterion. |
| Does Not Support | Most functionality doesn't meet the criterion. |
| Not Applicable | The criterion doesn't apply to the product. |

## Table 1: WCAG 2.1 Level A

| Criterion | Conformance | Remarks |
| --- | --- | --- |
| 1.1.1 Non-text Content | Partially Supports | Icon buttons, progress bars and form controls have text names, and decorative icons are hidden. The Reports charts are images of data without a full text alternative. The same data is available as text on the Sessions page, in the written progress narrative, and in the CSV export. |
| 1.2.1 Audio-only and Video-only (Prerecorded) | Not Applicable | No audio or video content. |
| 1.2.2 Captions (Prerecorded) | Not Applicable | No video. |
| 1.2.3 Audio Description or Media Alternative (Prerecorded) | Not Applicable | No video. |
| 1.3.1 Info and Relationships | Supports | Pages use landmarks (banner, navigation, main) and a level-1 heading per page. Data uses table markup, form fields have programmatic labels, and dialogs are labeled. The IEP dates on Analysis & Reports (5.2.0) are a region labeled "IEP dates", and Edit Session's note about a goal whose type changed (5.3.0) uses role="note". When One Tab at a Time (5.1.0, off by default) blocks Data Entry in a second tab, the notice replaces the page content and the page then has no level-1 heading: the notice's title is not marked up as a heading. The page title still reads "Data Entry \| Tallymetrics". |
| 1.3.2 Meaningful Sequence | Supports | DOM order matches the visual order. |
| 1.3.3 Sensory Characteristics | Supports | Instructions refer to button and field names, not only shape or position. |
| 1.4.1 Use of Color | Partially Supports | Trial results show icons (check, X, A) as well as color, and prompt levels show text abbreviations. Chart series are told apart by color, with a text legend. The IEP date badges on Analysis & Reports (5.2.0) state the status in words, for example "Overdue by 5 days" or "In 12 days", as well as by red or amber. |
| 1.4.2 Audio Control | Supports | The only sound is a short optional interval cue (under 3 seconds), started by the user. |
| 2.1.1 Keyboard | Supports | All functions work from the keyboard, including Data Entry, which also has keyboard shortcuts. Chart hover tooltips are mouse-only, and their values are available as text (see 1.1.1). On 12 December, the new Re-enter as and Keep the … data buttons in Edit Session (5.3.0), the One Tab at a Time switch in Settings and the notice's Use this tab instead button (5.1.0) were reached with Tab and worked with Enter or Space. |
| 2.1.2 No Keyboard Trap | Supports | Dialogs and menus close with Escape, and focus is not trapped anywhere. Since 5.3.1, closing a dialog returns focus to the button that opened it (see 2.4.3). |
| 2.1.4 Character Key Shortcuts | Supports | Data Entry's single-key shortcuts work only when no text field, dialog, or open list or menu has focus. Since versions 5.0.3 to 5.0.6 they follow the letter typed on non-US keyboard layouts, and an Option key symbol on a Mac no longer falls back to the US key (code review of src/lib/data-entry-hotkeys.ts; not tested on those layouts). They can be turned off in Settings → Interface → Single-Key Shortcuts in Data Entry. |
| 2.2.1 Timing Adjustable | Supports | The only time limit is the optional passcode auto-lock. It can be set from 5 to 60 minutes or turned off with passcode protection, and work in progress is kept when it locks. |
| 2.2.2 Pause, Stop, Hide | Supports | No moving content over 5 seconds. A short celebration animation ends by itself, and the interval timer is user-started and can be stopped. |
| 2.3.1 Three Flashes or Below Threshold | Supports | No flashing content. |
| 2.4.1 Bypass Blocks | Supports | A "Skip to main content" link is the first Tab stop. Landmarks are present. |
| 2.4.2 Page Titled | Supports | Each page has a unique title, for example "Data Entry \| Tallymetrics". |
| 2.4.3 Focus Order | Supports | Focus moves in reading order, and dialogs keep focus inside while open. Since 5.3.1, closing a dialog returns focus to the button that opened it, including dialogs whose first field takes focus as they open. On 12 December, Escape did so for Edit Session, View Details and Delete Session (Sessions), Add Student (Dashboard, Data Entry, and Data Entry with no students), Add New Template (Goals) and Back Up Now (Settings, also after Cancel). In Edit Session, Re-enter as and Keep the … data move focus to the button that replaces them, and after Use this tab instead focus goes to the page's main content. The Restore password, Student Access Lock PIN and student group name dialogs use the same shared dialog but were not checked in a browser. |
| 2.4.4 Link Purpose (In Context) | Supports | Link text names its destination. |
| 2.5.1 Pointer Gestures | Supports | No path or multipoint gestures are required. Sideways scrolling of student cards also has arrow buttons. |
| 2.5.2 Pointer Cancellation | Supports | Actions run on click (pointer up). |
| 2.5.3 Label in Name | Supports | Accessible names contain the visible text. Since 5.3.1, the Behavior Frequency tally button shows "Count: 4" and is named "Count: 4 (Behavior occurrences)", the Reports number tiles show "2 Held" and are named "2 Held. Show how it is worked out", and the Add Student button on the Data Entry bottom bar is named "Add Student". On 12 December, axe-core 4.14 found no label-content-name-mismatch on the five Reports tabs, in the Edit Session dialog or on Data Entry. |
| 2.5.4 Motion Actuation | Not Applicable | No motion-triggered functions. |
| 3.1.1 Language of Page | Supports | `lang="en"` is set. |
| 3.2.1 On Focus | Supports | Focus never triggers a change of context. |
| 3.2.2 On Input | Supports | Changing a setting or selection updates content in place, with no unexpected navigation. |
| 3.3.1 Error Identification | Supports | Errors (wrong passcode, mismatched passwords, failed saves) are described in text with `role="alert"` or a toast. |
| 3.3.2 Labels or Instructions | Supports | Fields have visible labels, and passcode rules are stated. |
| 4.1.1 Parsing | Supports | React-generated markup. (This criterion is obsolete in WCAG 2.2.) |
| 4.1.2 Name, Role, Value | Supports | Built on Radix UI components with ARIA roles and states. Custom controls have names, and the automated scan reports no name, role or value violations. The One Tab at a Time setting (5.1.0) is a switch labeled "One Tab at a Time" that reports its checked state. |

## Table 2: WCAG 2.1 Level AA

| Criterion | Conformance | Remarks |
| --- | --- | --- |
| 1.2.4 Captions (Live) | Not Applicable | No live media. |
| 1.2.5 Audio Description (Prerecorded) | Not Applicable | No video. |
| 1.3.4 Orientation | Supports | Works in portrait and landscape on iPad and phone. |
| 1.3.5 Identify Input Purpose | Supports | The app has no fields for the user's own personal data. Passcode fields use `autocomplete` (current-password and new-password). |
| 1.4.3 Contrast (Minimum) | Supports | The automated scan reports no contrast failures on any page or dialog. Two failures were fixed in this release: the Independent prompt color and the Sessions table header. The 16 November re-test found the attendance calendar's green and amber day colors at 3.3:1 and 3.2:1 behind white day numbers; they were darkened to 5.0:1 in the 16 November release, and the re-scan found no contrast failures. The 12 December re-check found no contrast failures in the IEP dates and their badges on Analysis & Reports, Edit Session's note and buttons for a goal whose type changed, or the One Tab at a Time notice, in all four color themes. |
| 1.4.4 Resize Text | Supports | Text can be enlarged to 200% with browser zoom on desktop and pinch zoom on iPad. The Display Size setting changes the overall zoom. The iPad viewport sets `maximum-scale` only to stop Safari's automatic zoom when a field is focused. iPadOS still allows pinch zoom, but this should be confirmed on the district's iPads. |
| 1.4.5 Images of Text | Supports | No images of text. |
| 1.4.10 Reflow | Supports | No horizontal page scrolling at 320 CSS px on Dashboard, Data Entry, Sessions, Settings or Privacy. Data Entry's row of student cards scrolls sideways by design, as a two-dimensional layout, and has arrow buttons. On 12 December, Analysis & Reports with the IEP dates and the One Tab at a Time notice on Data Entry also had no horizontal scrolling at 320 CSS px. |
| 1.4.11 Non-text Contrast | Supports | Field borders are about 3.05:1 against the background, and focus rings and selected states use the high-contrast gold accent. |
| 1.4.12 Text Spacing | Supports | Tested with WCAG text-spacing overrides on Data Entry, Settings, Sessions and Dashboard. Text that was cut off (dropdowns and ABC list items) was fixed in this release. |
| 1.4.13 Content on Hover or Focus | Partially Supports | Radix tooltips and menus can be dismissed with Escape and stay open while hovered. Recharts tooltips on the Reports charts disappear when the pointer leaves, and since 5.12.6 Escape hides them until the pointer moves again (not yet re-tested with assistive technology). Tooltips still appear on pointer hover only, so the criterion stays at Partially Supports until that is verified. |
| 2.4.5 Multiple Ways | Supports | Every page is reachable from the menu bar, Dashboard shortcuts, keyboard shortcuts (Alt+1–6) and the student sidebar. |
| 2.4.6 Headings and Labels | Supports | Descriptive page headings, section headings and field labels. |
| 2.4.7 Focus Visible | Supports | Every interactive element shows a visible focus ring. |
| 3.1.2 Language of Parts | Supports | All content is in English. |
| 3.2.3 Consistent Navigation | Supports | The same menu bar appears on every page, at the top or bottom as set by the user. |
| 3.2.4 Consistent Identification | Supports | Icons and labels are used consistently, for example Add Student and Save. |
| 3.3.3 Error Suggestion | Supports | Error messages say how to fix the problem, for example "Use at least 6 characters." |
| 3.3.4 Error Prevention (Legal, Financial, Data) | Supports | Deleting students, sessions or all data asks for confirmation, and bulk deletion requires typing DELETE. Unsaved Data Entry work is kept as a draft, and removing a slot asks before discarding it. Re-entering a session in a goal's new type in Edit Session (5.3.0) replaces the old data only when Save Changes is pressed, and Keep the … data undoes it before then. Backups allow recovery. |
| 4.1.3 Status Messages | Supports | Toast notifications use a polite live region and are announced without moving focus. The One Tab at a Time notice (5.1.0) uses role="status" with aria-live="polite"; it was not checked with a screen reader. |

## Known limitations and remediation plan

| Limitation | Criteria | Workaround today | Planned fix |
| --- | --- | --- | --- |
| Reports charts have no text alternative | 1.1.1 | The same data is on the Sessions page, in the written narrative and in the CSV export. For Goal Attainment Scaling, the GAS summary table gives each goal's levels as text, and a key under each GAS chart says what each level means. The At a glance table at the top of Reports gives every goal's status, latest value, average, target and trend as text, and each attendance calendar day is a button whose name reads out what happened that day | Add a "Show data as table" toggle under each chart |
| Chart series are told apart by color | 1.4.1 | A text legend names each series, and the narrative states the results. The attendance calendar marks each day ✓ (held) or ✕ (missed) as well as by color, with a key underneath | Done in 5.12.6 for the one line chart whose series looked alike (Syllable Fluency counts: the second series is dashed with square markers, and the legend shows the dash). Other line charts already used different dash patterns; bar series are still told apart by color and legend text |
| Chart tooltips can't be dismissed with Escape | 1.4.13 | Moving the pointer away hides them, and the values are available as text | Escape handling added in 5.12.6; pending a re-test |
| Pinch zoom on iPad not yet confirmed on district devices | 1.4.4 | Display Size setting; desktop browser zoom works | Confirm on a district iPad, and add larger Display Size options if needed |

Only automated testing and keyboard checks were done. A test with VoiceOver on iPad by the district's accessibility staff is recommended before wider rollout.

## Disclaimer

This report is a self-assessment written by the developer of Tallymetrics, based on the testing described above. It isn't an independent third-party audit. It describes the product as of the report date and version. Conformance may change as the app is updated, and the report will be revised when the planned fixes ship.
