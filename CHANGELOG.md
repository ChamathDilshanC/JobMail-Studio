# Changelog

This file records notable project changes. Releases are also published through GitHub Releases when a `vX.Y.Z` tag is pushed.

## Unreleased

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
