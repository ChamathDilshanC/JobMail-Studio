# Changelog

This file records notable project changes. Releases are also published through GitHub Releases when a `vX.Y.Z` tag is pushed.

## Unreleased

- Job Matches suggests job titles while you type, including Intern, Associate, and Senior versions. Titles come from the Job Portal Skills API and a built-in list, and any other title can still be typed.
- A title row that is left empty is now removed instead of causing an error on save.
- When a job source refuses a request, the search result and the server log show its HTTP status.
- Added **Daily Job Matches**: up to 10 job titles, a Sri Lanka or Global (remote only) search region, filters, and one search a day at the user's local time, with **Run now** once an hour.
  - Jobs come from ITPro.lk, Himalayas, and Jobicy. Intern.lk is built in but switched off. Other sites are offered as links only.
  - The same job from several sites is shown once, with every location and link, and never returns as new.
  - **Send application** opens Send Email filled in. The match is marked applied after a Gmail send, immediate or scheduled, and links to Email History.
  - Optional daily email with new matches, off by default.
- Account deletion now runs on the server, covers every collection with user data, and reports anything that is left.
- Deleting an account also revokes the app's access at Google. If that fails, the account is still deleted and the user is told how to remove the access.
- The data export now contains every resume profile, email, scheduled email, and cover letter, plus job preferences, matches, and runs. Before, it had only the default profile and the newest 50 emails. `resumeData` is replaced by the list `resumeProfiles`.
- The privacy policy explains what job searches send to job sources and how long matches are kept.
- Added a backup GitHub Actions trigger for job matches. The main trigger is a second cron-job.org job; see DEPLOYMENT.md.
- Corrected the repository address in the setup instructions.
- Scheduled emails are claimed atomically, so overlapping cron calls cannot send one twice. Interrupted sends are reported instead of repeated.
- Documented cron-job.org as the main scheduled-email trigger, with GitHub Actions as backup.
- Enforced session ownership on token refresh and on email, scheduling, cover-letter, and AI-generation routes. Existing users need to sign in once after this release.
- Added a Vitest suite and a CI test step.
- Added six role-targeted application templates:
  - Intern Software Engineer
  - Associate Software Engineer
  - Intern DevOps Engineer
  - Associate DevOps Engineer
  - IT Support Specialist
  - Software Developer
- Added per-template skill customization with add/remove controls, three-column organization, and reset-to-profile behavior.
- Template skill overrides are isolated from the main `Your Information` skills.
- Every skill selected for a template is rendered in the generated email; the previous six-skill display cap was removed.
- Added a larger send-email preview window.
- Made light/dark theme changes instant by disabling transition effects during the theme switch.
- Simplified the résumé attachment note to a bold, black, two-line paragraph.

## 1.5.3

- Current application version recorded in `package.json`.
- Includes Gmail/Outlook sending, background scheduled Gmail delivery, AI-assisted resume parsing, resume profiles, email history, open tracking, cover letters, DevResume integration, and the template gallery.
