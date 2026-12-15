# Database Guide

## Connection

The application uses the MongoDB driver through `lib/mongodb.ts`. The database name is `job_email_generator`. `MONGODB_URI` can point to Azure Cosmos DB for MongoDB, MongoDB Atlas, or another compatible MongoDB deployment.

## Collections

### `resumes`

Stores one document per user/profile. Important fields include `userId`, `profileId`, `profileName`, `isDefault`, `personalInfo`, `socialLinks`, `workExperiences`, `education`, `projects`, `skills`, `createdAt`, and `lastUpdated`.

The API enforces one default profile per user when profile data is saved. Legacy profile migration is handled by the resume route for existing data.

### `resume_cv_files`

Stores the tagged uploaded CV separately from `resumes`:

```text
userId, profileId, fileName, mimeType, data (base64), size, uploadedAt
```

There is a unique compound index on `{ userId: 1, profileId: 1 }`.

### `google_auth_tokens`

Stores the server-side OAuth token record keyed by `userId`. Refresh tokens are encrypted before persistence. Do not read or export this collection as application data. Account deletion revokes the token at Google before the record is removed.

### `email_history`

Stores sent and failed email records, application status, recipient/company/position metadata, HTML body, tracking ID, open counts, and first/last-open timestamps.

Indexes created by the route:

```text
{ userId: 1, sentDate: -1 }
{ userId: 1, applicationStatus: 1 }
{ userId: 1, status: 1 }
{ trackingId: 1 }
```

### `scheduled_emails`

Stores pending, sending, sent, failed, or cancelled scheduled messages, including `userId`, `scheduledFor`, message body, attachments, tracking metadata, and status. `claimId`, `claimedAt`, and `sendStartedAt` record which cron call is sending a message and how far it got. `jobMatchId` is set when the email answers a job match.

Indexes:

```text
{ status: 1, scheduledFor: 1 }
{ userId: 1, status: 1 }
```

### `devresume_connections`

Stores the one-to-one link between a JobMail Studio user and a DevResume account. Unique sparse indexing prevents one DevResume account or one JobMail Studio account from being linked multiple times.

### `cover_letters`

Stores saved generated or edited cover letters by user/profile, company, position, content, optional job description, name, template, and timestamps.

### `job_preferences`

Stores one document per user: job titles, region, filters, result limit, daily time, time zone, and the digest choice. `nextRunAt` (UTC), `lease`, `attempts`, `ticks`, and `retryAt` belong to the scheduler.

```text
{ userId: 1 } unique
{ enabled: 1, nextRunAt: 1 }
```

### `job_matches`

Stores one document per user and job, with every posting found in `sources`, the matched title, the status (`new`, `viewed`, `applied`, or `dismissed`), and links to `email_history` and `scheduled_emails`. Documents expire 90 days after the job was last seen.

```text
{ userId: 1, jobHash: 1 } unique
{ userId: 1, createdAt: -1 }
{ userId: 1, status: 1, createdAt: -1 }
{ userId: 1, urlKeys: 1 }
{ sources.id: 1, sources.checkedAt: 1 }
{ expireAt: 1 } TTL
```

### `job_match_runs`

Stores the result and the statistics per source of each search. Documents expire after 30 days.

```text
{ userId: 1, runKey: 1 } unique
{ userId: 1, startedAt: -1 }
{ expireAt: 1 } TTL
```

### `job_cache` and `job_sources`

Shared by all users, without user data. `job_cache` keeps each source result for 36 hours, with a unique index on `key` and a TTL index on `expireAt`. `job_sources` holds one on/off switch per source or link-out button; see [DEPLOYMENT.md](./DEPLOYMENT.md#switch-a-source-on-or-off).

`lib/jobs/collections.ts` creates the job match collections and indexes on first use. See [docs/JOB_MATCHING.md](./docs/JOB_MATCHING.md#2-data-model) for every field.

## Ownership and deletion

Application queries should include `userId` in filters. Resume, CV, scheduled-email, cover-letter, and email-history queries use ownership filters, with the user ID taken from the verified session or Google identity. Resume profile deletion removes its tagged CV file. Account deletion (`DELETE /api/account`) first uses the stored token to revoke the app's Google access, then removes the user's documents from every collection listed in `lib/account.ts`, then counts what is left and reports any collection that still has data. Add each new collection with user data to that list; a test fails if one is missing.

The data export (`GET /api/account/export`) reads every document of the user from `resumes`, `email_history`, `scheduled_emails`, `cover_letters`, `job_preferences`, `job_matches`, and `job_match_runs`. `EXPORT_COLLECTIONS` in `lib/account.ts` lists them with the fields left out. The file contents in `scheduled_emails.attachments` and `resume_cv_files`, the `devresume_connections` link, and `google_auth_tokens` are not exported.

## Backups and migrations

No migration framework is currently checked into the repository. Before changing document shapes or indexes:

1. Export or snapshot the affected collections.
2. Make the API tolerant of old and new shapes where practical.
3. Test with a disposable database.
4. Deploy the code before running any destructive migration.
5. Verify counts and representative documents after migration.
