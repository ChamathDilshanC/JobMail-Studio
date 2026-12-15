# Security Policy

## Reporting a vulnerability

Please report security issues privately to **dilshancolonne123@gmail.com**. Include:

- a clear description of the issue;
- affected route, component, or deployment;
- reproducible steps or a minimal proof of concept;
- potential impact and any suggested mitigation.

Do not include real OAuth tokens, database credentials, resume files, or other personal data in a report. Redact them or use synthetic values.

## Security model

- Google sign-in uses the OAuth authorization-code flow.
- Google refresh tokens are encrypted with AES-256-GCM before being stored in MongoDB.
- Refresh tokens are not returned to browser code.
- Sign-in issues a signed, httpOnly, SameSite session cookie valid for 48 hours. Token refresh, email history, scheduled email, cover letter, job match, account, and AI generation routes derive ownership from that session and reject mismatched client-supplied IDs.
- Both cron endpoints require `Authorization: Bearer <CRON_SECRET>` and refuse every request when the secret is not configured.
- Job-posting URL fetching rejects loopback, private, link-local, and other unsafe destinations before making the request.
- Tracking pixels return the same 1×1 response even when a tracking ID is unknown, avoiding ID enumeration.
- Account deletion asks Google to revoke the app's access before the stored token is deleted. If that fails, deletion continues, the failure is logged without the token or user, and the user is told how to remove the access in their Google account.
- Account deletion removes the account's documents from every collection with user data, including the stored Google token, and reports anything it could not delete.
- Job match routes validate every body and query with `zod`, and every query includes the user ID from the session.
- Job sources are contacted only at fixed addresses. Their text is converted to plain text, only `http` and `https` links are kept, and extracted email addresses must pass a strict pattern before they reach a Gmail header.
- Job match logs contain error types and run codes, never job titles, email addresses, or tokens.
- The data export is limited to the user in the session. It leaves out tokens, tracking IDs, and attached files, and is sent with `Cache-Control: no-store`.
- Job sources never learn who is searching. Himalayas receives a job title and country; the others return one list for all users.
- The daily digest is off by default and goes only to the signed-in user's own address.
- Resume/profile/CV APIs derive ownership from the verified Google bearer token and reject mismatched client-supplied IDs.
- DevResume generation requires the authenticated JobMail Studio user to have a one-to-one linked DevResume account; upstream calls use a server-only shared secret.
- Tailored generation validates UUID request IDs, bounds role/company/job-description input, polls only the matching request, validates PDF content, and caps the returned artifact at 5 MB.
- Tailored generation runs against an isolated copy of resume data and a short-lived GitHub artifact; it does not commit role-specific data to the canonical resume or expose GitHub credentials to the browser.
- Resume and tagged-CV APIs verify the Google bearer token and reject cross-account `userId` values.
- The DevResume bridge uses timing-safe shared-secret checks, one-to-one linked-account ownership, UUID-only polling IDs, bounded inputs, PDF-only responses, and a 5 MB artifact limit. Tailored PDFs are isolated GitHub Actions artifacts and do not replace the canonical resume.

## Deployment hygiene

Keep secrets only in local environment files or the Vercel/GitHub secret stores. Before opening a pull request, check the staged file list and verify that no `.env`, key, token, or private export is included.

## Supported versions

The `main` branch and the current production deployment are the supported versions. Older tags may not contain current security fixes; upgrade before reporting an issue against an old release.
