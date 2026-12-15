# Testing Guide

## Automated validation

Run the same checks used by CI:

```bash
npm ci
npm test
npm run build
npx tsc --noEmit
```

`next build` should run before the standalone TypeScript command because it generates Next.js ambient types in a clean checkout.

For focused lint feedback:

```bash
npm run lint
```

`npm test` runs the Vitest suites in `tests/`. They cover session signing, route ownership checks, the scheduled-email cron, account deletion (with Google access), the data export, the privacy page's job search facts, and Daily Job Matches (`tests/jobs/`): title matching, email extraction, region rules, source adapters, cache, scheduler, API routes, prefill, and digest. Job sources are tested with fixtures and never called. The database suites run an in-memory MongoDB through `mongodb-memory-server`, which downloads a MongoDB binary the first time. No external database or secrets are needed. Browser flows are not automated, so also use the manual smoke checks below.

## Manual smoke checklist

### Authentication and profile

- Sign in and sign out successfully.
- Load `Your Information` and confirm profile data persists after refresh.
- Create, rename, switch, and delete a non-default resume profile.
- Upload a CV and confirm the tagged file appears for the selected profile.
- With a disposable account, export the data, delete the account, and confirm that JobMail Studio is gone from <https://myaccount.google.com/connections>. Signing in again must ask for consent and start empty.

### Email generation

- Enter company, role, and recipient details.
- Select a standard and a role-targeted template.
- Preview with resume data and confirm all selected template skills are present.
- Add/remove template skills and confirm the change does not modify `Your Information` skills.
- Use **Reset to Profile Skills** and confirm only that template falls back to the profile skills.
- Open the send preview, verify the larger viewport, and check the attachment notice.
- Toggle light/dark mode and confirm the color change is immediate.

### Sending and scheduling

- Send a test message through Gmail with a non-sensitive recipient.
- Verify attachment names and the generated subject/body.
- Test Outlook mailto fallback without sending real personal data.
- Schedule a test message, confirm it appears as pending, and cancel it before delivery.

### Job matches

- Save titles with the Sri Lanka region, run a search, and confirm the sources and matches shown.
- Switch to **Global (remote only)**, choose countries, and confirm the "remote only" wording.
- Press **Run now** twice and confirm the second attempt names the waiting time.
- Open **Send application**, check the recipient, company, position, and template, and send to a test address. Confirm the match shows **Applied** and opens the email in History.
- Schedule an application, confirm the match shows **Scheduled**, cancel the email, and confirm the match is open again.
- Click each **Also search on** button by hand. Do not use a script, because most of these sites forbid automated access.
- On a phone-sized screen, confirm the page does not scroll sideways.

### History and integrations

- Confirm a sent message appears in History and can update application status.
- Confirm open tracking updates when enabled.
- Test DevResume connect/disconnect with a test account or mocked code.
- Verify job URL parsing rejects private/loopback destinations.

## Regression evidence

For UI changes, include the affected route and a screenshot or short manual verification note in the pull request. For API changes, include request method, required fields, expected status, and a safe example response.
