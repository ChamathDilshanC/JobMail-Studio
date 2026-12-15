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
    Cron[cron-job.org every 5 minutes, GitHub Actions as backup]
    Vercel[Vercel deployment]

    Browser --> UI
    UI --> API
    API --> DB
    UI --> Google
    API --> Google
    API --> Gemini
    API --> External
    Cron --> API
    Vercel --> UI
    Vercel --> API
```

## Main layers

### UI and navigation

- `app/page.tsx` and `AuthGate` select the signed-out landing page or signed-in application shell.
- `app/pages/` contains the main feature pages: Send Email, Resume Builder, Email Templates, History, Scheduled, Profile, Cover Letter, and supporting pages.
- `components/` contains reusable UI, sidebar, authentication, upload, dialog, and form primitives.
- `app/providers.tsx` owns Google auth, app auth context, theme state, and toast notifications.

### Domain and integration logic

- `lib/emailTemplateGenerator.ts` produces plain-text and HTML email variants for the template catalog.
- `lib/templateSkillsService.ts` stores per-user, per-profile, per-template skill overrides in browser local storage. The main resume profile remains independent.
- `lib/resumeDataService.ts` and `lib/scheduledEmailService.ts` wrap API calls for their domains.
- `lib/googleAuth.ts`, `lib/sendGmail.ts`, and `lib/gmailClient.ts` handle OAuth/token refresh and Gmail message construction.
- `lib/resumeAiParser.ts` and `lib/coverLetterAi.ts` call Gemini only on server-side API paths.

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
