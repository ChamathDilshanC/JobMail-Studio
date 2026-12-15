# API Reference

All paths are relative to the deployed application URL. Email history,
scheduled-email, cover-letter, AI-generation, and token routes authenticate with
the httpOnly `jobmail_session` cookie issued at sign-in. Resume, CV, and
integration routes authenticate with the
`Authorization: Bearer <Google access token>` header. Both derive ownership from
the verified identity: a missing or invalid identity returns `401`, and a
`userId` body/query value that does not match it returns `403`. The cron route
uses a separate bearer secret.

## Authentication

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/auth/google/exchange` | POST | Exchange a Google authorization code, store the encrypted refresh token, set the session cookie, and return an access token. Body: `{ code }`. |
| `/api/auth/session` | GET | Return `{ userId }` for a valid session, otherwise `401`. |
| `/api/auth/session` | DELETE | End the session by clearing the cookie. |
| `/api/auth/google/status` | GET | Check whether the signed-in user has a stored refresh token. |
| `/api/auth/google/refresh` | POST | Mint an access token for the signed-in user. Requires the session cookie; no body. Returns `502` if Google cannot refresh the credentials. |

## Resume and CV

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/resume` | GET | Load the default profile, a profile by `profileId`, or all profiles with `?list=true`; ownership comes from the Google bearer token. |
| `/api/resume` | POST | Create or update an authenticated user's profile. Body includes profile data and optional `profileId`, `profileName`, and `isDefault`. |
| `/api/resume` | DELETE | Delete one profile with `profileId`, or all profiles when no `profileId` is supplied. Tagged CV files are deleted with the profile. |
| `/api/resume/cv` | GET | Load CV metadata or data for the authenticated user and `profileId`; use `meta=true` to omit the base64 file data. |
| `/api/resume/cv` | POST | Store or replace a tagged CV for the authenticated user. Body: `profileId`, `fileName`, `mimeType`, and base64 `data`. |
| `/api/resume/cv` | DELETE | Delete a tagged CV for the authenticated user and `profileId`. |
| `/api/resume/parse` | POST | Parse a PDF, DOC, or DOCX resume. Body: `fileName`, `mimeType`, and base64 `data`. Returns `{ success, resumeData }`. |

## Email generation and delivery

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/email/generate` | POST | Generate an AI email from a stored resume profile. Body: `profileId`, `companyName`, `position`, `jobDescription`, optional `tone`, and `length`. |
| `/api/send-email` | POST | Send through Gmail. Body includes `to`, `subject`, `body`, optional HTML/attachments, and a valid `accessToken`. |
| `/api/job-url/parse` | POST | Safely fetch and parse a job page. Body: `{ url }`. Returns extracted company, position, description, and source details when available. |
| `/api/track/[trackingId]` | GET | Record an email open and return a 1×1 tracking response. The response is intentionally non-enumerating. |

## Scheduled email delivery

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/scheduled-emails` | GET | List a user's scheduled messages or load one with `id`. |
| `/api/scheduled-emails` | POST | Create a pending message. Required fields: `to`, `subject`, `bodyHtml`, and `scheduledFor`; optional attachments and tracking metadata are supported. |
| `/api/scheduled-emails` | PATCH | Update a pending message by `id`, including scheduled time or cancellation state. |
| `/api/scheduled-emails` | DELETE | Delete a scheduled message by `id`. |
| `/api/cron/process-scheduled-emails` | GET | Process due messages. Requires `Authorization: Bearer <CRON_SECRET>`. |

## Email history and cover letters

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/email-history` | GET | List history, return stats with `stats=true`, or load full HTML with `bodyFor=<emailId>`. Supports `limit` and `offset`. |
| `/api/email-history` | POST | Save a sent/pending/failed email history entry. Body contains the email metadata. |
| `/api/email-history` | PATCH | Update `applicationStatus` for an `emailId` owned by the signed-in user. |
| `/api/email-history` | DELETE | Delete one history entry with `emailId`, or multiple entries with a JSON body containing `emailIds`. The response includes `deletedCount`. |
| `/api/cover-letter` | GET | List saved cover letters, optionally filtered by `query`. |
| `/api/cover-letter` | POST | Save a cover letter. Requires `profileId`, `companyName`, `position`, and `content`. |
| `/api/cover-letter` | DELETE | Delete a saved cover letter by `id`. |
| `/api/cover-letter/generate` | POST | Generate a cover letter from a stored profile and job details. |

## Integrations and lookups

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/integrations/devresume/connect` | POST | Verify a DevResume connection code and create a one-to-one link for the signed-in user. |
| `/api/integrations/devresume/status?devresumeAccountId=...` | GET | Read the current DevResume connection status. |
| `/api/integrations/devresume/status?devresumeAccountId=...` | DELETE | Disconnect the linked DevResume account. |
| `/api/integrations/devresume/resume` | GET | Proxy the latest DevResume PDF after bearer authentication and one-to-one integration verification. |
| `/api/integrations/devresume/generate` | POST | Start a tailored DevResume PDF generation. Body: `targetRole`, `targetCompany`, and optional `jobDescription`; requires a connected DevResume account. |
| `/api/integrations/devresume/generate?requestId=...` | GET | Poll a tailored generation request. Returns status/progress while running and the validated PDF payload when complete. |
| `/api/github/repos?username=...` | GET | Load public GitHub repositories for project import. |
| `/api/universities/search?name=...&country=...` | GET | Proxy university lookup results. `name` is required; `country` is optional. |

## Error conventions

Errors are JSON objects with an `error` string and an HTTP status. Common statuses are `400` for invalid input, `401` for missing identity/credentials, `404` for missing records, `409` for integration conflicts, `502` for upstream integration failures, and `500` for unexpected server errors.

## Limits and notes

- AI job descriptions are limited to 30,000 characters by the email-generation route.
- Cover-letter text is bounded by the route's maximum text size.
- CV data is stored separately from the resume profile to avoid loading large base64 blobs with normal profile reads.
- Tailored DevResume requests are limited, authenticated, tied to the connected account, and returned only after the upstream PDF is validated and capped at 5 MB. The workflow uses a short-lived artifact and never overwrites the canonical resume.
- The browser calls the external skills service through `lib/skillsApiClient.ts`; JobMail Studio does not expose a local skills route.
