# Architecture

## System summary

JobMail Studio is a Next.js 14 App Router application. The browser renders the authenticated app shell and client-side workflows; Next.js route handlers provide persistence and integrations; Vercel hosts the web application; MongoDB-compatible storage holds user data.

```mermaid
flowchart TB
    Browser[Browser client]
    UI[Next.js client pages]
    API[Next.js API route handlers]
    DB[(MongoDB / Azure Cosmos DB for MongoDB)]
    Google[Google OAuth + Gmail API]
    Gemini[Google Gemini API]
    External[Job posting, skills, university, DevResume APIs]
    Jobs[Job sources: ITPro.lk, Himalayas, Jobicy]
    Cron[cron-job.org every 5 minutes, GitHub Actions as backup]
    Vercel[Vercel deployment]

    Browser --> UI
    UI --> API
    API --> DB
    UI --> Google
    API --> Google
    API --> Gemini
    API --> External
    API --> Jobs
    Cron --> API
    Vercel --> UI
    Vercel --> API
```

## Main layers

### UI and navigation

- `app/page.tsx` and `AuthGate` select the signed-out landing page or signed-in application shell.
- `app/pages/` contains the main feature pages: Send Email, Job Matches, Resume Builder, Email Templates, History, Scheduled, Profile, Cover Letter, and supporting pages.
- `components/` contains reusable UI, sidebar, authentication, upload, dialog, and form primitives.
- `app/providers.tsx` owns Google auth, app auth context, theme state, and toast notifications.

### Domain and integration logic

- `lib/emailTemplateGenerator.ts` produces plain-text and HTML email variants for the template catalog.
- `lib/templateSkillsService.ts` stores per-user, per-profile, per-template skill overrides in browser local storage. The main resume profile remains independent.
- `lib/resumeDataService.ts` and `lib/scheduledEmailService.ts` wrap API calls for their domains.
- `lib/googleAuth.ts`, `lib/sendGmail.ts`, and `lib/gmailClient.ts` handle OAuth/token refresh and Gmail message construction.
- `lib/resumeAiParser.ts` and `lib/coverLetterAi.ts` call Gemini only on server-side API paths.
- `lib/jobs/` holds Daily Job Matches: title matching, source adapters, shared cache, scheduler, and Send Email prefill.
- `lib/account.ts` lists every collection with user data. Account deletion and the data export use it, and a test fails if a collection is missing from it.

### Server routes

Route handlers under `app/api/` validate request shapes, call external services, and read/write MongoDB collections. See [API.md](./API.md) for the route contract.

## Email generation flow

```mermaid
sequenceDiagram
    participant U as User
    participant S as Send Email UI
    participant T as Template generator
    participant P as Preview / editor
    participant G as Gmail or Outlook
    participant D as Database

    U->>S: Enter company, role, recipient, and options
    S->>T: Generate from selected template and resume profile
    T-->>S: subject, bodyText, bodyHtml
    S->>P: Preview, edit, or regenerate
    U->>S: Confirm send or schedule
    S->>G: Send now, or store scheduled message
    S->>D: Save history and scheduled state
```

## Resume and skill isolation

Resume profile fields and the main selected skill list are persisted through `/api/resume`. Template-specific skills are intentionally stored separately in local storage under a user/profile key. Selecting, adding, removing, or resetting skills for one template does not mutate the `Your Information` profile or another template. If a template has no override, the generator falls back to the profile's selected skills.

## Background scheduling

1. The user creates a pending record through `/api/scheduled-emails`.
2. cron-job.org calls `/api/cron/process-scheduled-emails` every five minutes with `CRON_SECRET`. GitHub Actions (`.github/workflows/scheduled-email-cron.yml`) is a backup trigger.
3. `lib/scheduledEmailProcessor.ts` claims one due message at a time with an atomic update from `pending` to `sending`, so overlapping calls never share a message.
4. It obtains an access token from the encrypted refresh token, records `sendStartedAt`, sends through Gmail, marks the message `sent`, and saves history.
5. If a call is cut off, a later one settles its claim after five minutes. Messages that never reached the send step return to `pending`. Messages that may have been delivered become `failed` with `delivery_unconfirmed` and are never resent automatically.

## Daily Job Matches

```mermaid
flowchart LR
    Cron[cron-job.org every 5 minutes] --> Route["/api/cron/job-matches"]
    Run[Run now] --> Runner
    Route --> Claim[Claim one due user] --> Runner[Match runner]
    Runner --> Cache[(job_cache)]
    Cache -- first request of the day --> Sources[Source adapters]
    Runner --> Store[(job_matches, job_match_runs)]
    Store --> Page[Job Matches page]
    Page --> Send[Send Email, prefilled]
```

1. `/api/job-preferences` saves titles, region, filters, and a local time. `lib/jobs/nextRun.ts` turns that into `nextRunAt` in UTC, including daylight saving changes.
2. Every five minutes, `lib/jobs/scheduler.ts` claims one due user at a time with a two-minute lease, so overlapping triggers never share a user. A unique run key allows one daily run per user.
3. `lib/jobs/collect.ts` loads each source through the shared cache, so a query reaches a site once a day however many users need it. It also keeps each site's minimum gap between requests.
4. `lib/jobs/merge.ts` keeps full title matches in the chosen region, merges the same job across sites, and drops jobs the user has already seen. The 10, 15, or 20 limit applies after that.
5. If time runs out, the run continues at the next call. If every source fails, it is tried again after 10 and then 30 minutes.
6. **Send application** passes the job to Send Email through session storage. After a Gmail send, immediate or scheduled, the match is marked applied.

Sites that do not allow automated access are never contacted by the server. The page only offers links to them. See [docs/JOB_MATCHING.md](./docs/JOB_MATCHING.md) for the full design.
