# Daily Job Matches: design

**Status:** proposed, awaiting approval. No feature code has been written.
**Evidence date:** 15 December 2026. API behaviour, terms and yields below were checked on that date.

Each user saves a list of job titles and a daily time. Once a day, JobMail Studio searches permitted job
sources, keeps only full title matches the user has not seen before, and shows them on a **Job Matches**
page. Matches with an application email open the existing Send Email page, already filled in.

## Decisions to approve

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Cron trigger | Use cron-job.org every 5 minutes, with GitHub Actions as fallback. GitHub alone cannot honour a chosen time (section 6.1). |
| D2 | Sources in the first release | ITPro.lk and Himalayas (section 4). |
| D3 | Meaning of "100% match" | Full match after normalisation, ignoring word order for seniority words and ignoring labels such as "Remote" (section 5). |
| D4 | Account deletion | Add a server-side `DELETE /api/account` covering every collection, because the current flow is incomplete (section 3.3). |
| D5 | New packages | `zod` for validation; `vitest` and `mongodb-memory-server` for tests. The repository has no validator or test runner today. |

## 1. Flow

```mermaid
flowchart TB
    Prefs[User saves titles, filters, limit, time and timezone]
    Next[(job_preferences.nextRunAt in UTC)]
    Tick[cron-job.org every 5 min<br/>GitHub Actions as fallback]
    Route["/api/cron/job-matches<br/>CRON_SECRET check"]
    Claim{Atomic claim<br/>of one due user}
    Cache{Query in<br/>job_cache today?}
    Sources[JobSource adapters<br/>ITPro.lk, Himalayas]
    Norm[Normalise to NormalizedJob]
    Match[matchJobTitle and filters]
    Dedupe[Drop jobs this user has seen]
    Enrich[Load details for matches only<br/>extract application email]
    Store[(job_matches and job_match_runs)]
    UI[Job Matches page]
    Digest[Optional digest through Gmail helper]
    Send[Existing Send Email page, prefilled]
    History[(email_history)]

    Prefs --> Next
    Tick --> Route --> Claim
    Next --> Claim
    Claim --> Cache
    Cache -- no --> Sources --> Norm --> Match
    Cache -- yes --> Match
    Match --> Dedupe --> Enrich --> Store
    Store --> UI
    Store --> Digest
    UI --> Send --> History
    History -. marks match applied .-> Store
```

## 2. Data model

The database is an Azure Cosmos DB for MongoDB **vCore** cluster (now named Azure DocumentDB). It is billed by
cluster size, not per request, so there is no RU cost to manage. The goals are small documents and indexed
queries. TTL and unique indexes and `findAndModify` are all supported.

Names use snake_case to match `email_history` and `scheduled_emails`. Indexes are created through the existing
`ensureIndexes` pattern. Unique index builds block writes, so they are created while the collections are empty.

### `job_preferences`: one document per user

| Field | Notes |
| --- | --- |
| `userId` | Google `sub` from the verified token |
| `titles` | `[{ id, label, normalized }]`, 1 to 10 entries in user order, 2 to 80 characters, no duplicates after normalisation |
| `filters` | `{ country?: ISO-2, location?: string, remoteOnly: boolean, jobTypes: JobType[] }` |
| `resultLimit` | `10`, `15` or `20`, enforced by the API schema and again by the runner |
| `enabled`, `runAtLocal`, `timeZone` | Toggle, `"HH:mm"`, IANA zone |
| `nextRunAt` | UTC date; `null` when disabled |
| `lastScheduledRunAt`, `lastManualRunAt` | Daily guard and "Run now" rate limit |
| `lease` | `{ id, until }` or `null` |
| `attempts`, `lastError` | Retry state; `lastError` is a short code, not a raw message |
| `digestEnabled`, `digestEmail` | Off by default; the address comes from the verified token, never from the request body |

Indexes: unique `{ userId: 1 }`; `{ enabled: 1, nextRunAt: 1 }`.

### `job_cache`: shared source results

`key` (source + normalised title + source-side filters + UTC date), `source`, `jobs: NormalizedJob[]`,
`fetchedAt`, `expireAt`. Failed requests are never cached.

Indexes: unique `{ key: 1 }`; TTL on `{ expireAt: 1 }`, 36 hours after the fetch.

### `job_match_runs`: one document per run

`userId`, `runKey` (`2026-12-16` for scheduled runs, `manual:<timestamp>` for manual ones), `trigger`,
`status` (`running | success | partial | failed`), `startedAt`, `durationMs`, `counts` (`fetched`, `matched`,
`duplicates`, `stored`), `sources: [{ id, requests, cacheHits, jobs, ms, errorCode? }]`, `expireAt`.

Indexes: unique `{ userId: 1, runKey: 1 }`; `{ userId: 1, startedAt: -1 }`; TTL after 30 days.

### `job_matches`: one document per user and job

| Group | Fields |
| --- | --- |
| Identity | `userId`, `runId`, `jobHash`, `urlKey`, `source`, `sourceJobId` |
| Job | `title`, `company`, `location`, `isRemote`, `jobType`, `postedAt`, `closesAt`, `salary: { min, max, currency, period } \| null` |
| Contact | `applyUrl`, `companyWebsite`, `applicationEmail`, `emailIsPersonal` |
| Text | `excerpt` (300 characters), `description` (plain text, 8,000 characters, stored only when there is an application email) |
| Match | `matchedTitle`, `matchScore` (100 for now), `matchReason` (`exact` or `normalized`), `matcherVersion` |
| State | `status`, `viewedAt`, `appliedAt`, `appliedVia` (`email` or `site`), `emailHistoryId`, `scheduledEmailId`, `createdAt`, `expireAt` |

Indexes: unique `{ userId: 1, jobHash: 1 }`; `{ userId: 1, createdAt: -1 }`;
`{ userId: 1, status: 1, createdAt: -1 }`; `{ userId: 1, urlKey: 1 }`; TTL on `{ expireAt: 1 }`.

**Deduplication.** `jobHash` is SHA-256 of normalised title, company and location. `urlKey` is the apply URL
without tracking parameters. A job is dropped if either is already stored for that user. This happens **before**
the result limit, so seen jobs do not use up slots.

**Retention.** Matches expire after 90 days. If a job is still live when a later run finds it again, its expiry
moves forward, so it does not return as new. Jobs past `closesAt` are hidden, as the Himalayas terms require.

### Change to existing collections

`scheduled_emails` gets an optional `jobMatchId`, so the existing cron can mark a match applied when a scheduled
email is actually sent. No migration is needed.

## 3. API

User routes call the existing `getGoogleUser()` helper and take `userId` only from the verified bearer token.
Errors keep the current `{ error: string }` shape.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/job-preferences` | none | `{ preferences }`, with defaults if never saved |
| `PUT /api/job-preferences` | titles, filters, `resultLimit`, `enabled`, `runAtLocal`, `timeZone`, `digestEnabled` | `{ preferences }` including `nextRunAt`; `400` if invalid |
| `GET /api/job-matches` | `?status=&runId=&cursor=&limit=` | `{ matches, nextCursor }` |
| `GET /api/job-matches/runs` | `?limit=` (up to 30) | `{ runs }` |
| `PATCH /api/job-matches/[id]` | `{ status, emailHistoryId?, appliedVia? }` | `{ match }`; `404` if not the user's |
| `POST /api/job-matches/run` | none | `{ run }`; `429` with `Retry-After` within an hour of the last manual run |
| `GET` or `POST /api/cron/job-matches` | `Authorization: Bearer <CRON_SECRET>` | `{ claimed, succeeded, failed, deferred }` |
| `DELETE /api/account` | none | `{ success, deleted }` |

### 3.1 Example

```json
PUT /api/job-preferences
{
  "titles": ["Software Engineer Intern", "Frontend Developer"],
  "filters": { "country": "LK", "remoteOnly": false, "jobTypes": ["internship", "full-time"] },
  "resultLimit": 15,
  "enabled": true,
  "runAtLocal": "08:00",
  "timeZone": "Asia/Colombo",
  "digestEnabled": false
}
```

The response repeats these values and adds `"nextRunAt": "2026-12-16T02:30:00.000Z"`.

### 3.2 Linking to History

Before setting `emailHistoryId`, the server checks that the history record belongs to the same user.
`saveEmailToHistory()` currently returns a boolean; it will return the new record's ID so the page can link it.

### 3.3 Export and deletion

Export will include preferences and matches.

Deletion needs more than adding collections. The current **Delete Account** button calls `DELETE /api/resume`
without the bearer token that route requires, and does not check the response. It also deletes only the first 50
history records and leaves scheduled emails, cover letters, the DevResume link and the stored Google token.
D4 replaces this with one authenticated server route that clears every collection and reports failures.

## 4. Job sources

### 4.1 What live data showed

I requested real listings from each open API and looked for application emails in the descriptions.

| Source | Fit | Sample | Application emails | Verdict |
| --- | --- | --- | --- | --- |
| **ITPro.lk** | Sri Lankan IT jobs | 100 newest jobs, about 11 days | **18 in 100**, all genuine "send your CV" addresses | **Use** |
| **Himalayas** | Remote jobs, filter by country including Sri Lanka | 103 results for 3 titles | None in 103 | **Use** |
| Jobicy | Remote | 50 jobs | 10 contain an address; none looked like an application address | Later |
| Remote OK | Remote | 100 latest | 20 contain an address; at most 1 looked like an application address | Not now |
| Arbeitnow | Mostly Germany | 300 jobs | None | No: commercial use needs a paid agreement |
| Remotive | Remote | 12 results | 2 in 12 | No: terms forbid collecting sign-ups to show listings, and our app requires sign-in |
| Adzuna | Sri Lanka coverage not confirmed | Not called, needs a key | Not checked | No: free tier is for evaluation, revenue use needs a licence, and contacting content providers breaches its terms |
| JSearch | Broad, through Google for Jobs | Not called, needs a key | Not checked | No: it resells LinkedIn, Indeed and Glassdoor listings, which this project rules out |
| Greenhouse, Lever | One company per request | Greenhouse returned a full board | Not checked | Later, with a curated company list |

### 4.2 Chosen sources

| | ITPro.lk | Himalayas |
| --- | --- | --- |
| Access | Documented public REST API, no key for reading | Documented public API; optional free key |
| Calls | `GET /search?q=&order_by=date`, then `GET /jobs/{id}` for matches only | `GET /jobs/api/search?q=&country=&sort=recent` |
| Limits | None published; we send one request at a time, spaced out | With a key, 60 per minute and 10,000 per day; without one, a shared allowance |
| Salary | Not provided | Provided on some jobs (26 of 103), with currency and period |
| Company website | Provided on 94 of 100 jobs | Not provided |
| Terms | Promotes the API for bots, widgets and dashboards; the terms page sets no API-specific rules | Commercial use allowed with conditions, below |

**Himalayas conditions we must build in:** every Apply action uses its `applicationLink`; a visible source link
appears on each job; listings are not passed to third parties; expired jobs are removed. Each adapter therefore
declares `allowsEmailApply`. It is `false` for Himalayas, so those cards never show **Send application**.

ITPro.lk publishes no explicit reuse licence. I recommend emailing them before launch to confirm our use.

### 4.3 Adapter contract

```ts
interface JobSource {
  id: JobSourceId;
  label: string;
  allowsEmailApply: boolean;
  supports(query: JobQuery): boolean; // ITPro.lk is skipped for countries other than LK
  search(query: JobQuery, signal: AbortSignal): Promise<NormalizedJob[]>;
  enrich?(job: NormalizedJob, signal: AbortSignal): Promise<NormalizedJob>;
}
```

`enrich` runs only for jobs that already matched, which keeps detail requests low. The first release contacts
only these two fixed API hosts. It does not fetch posting pages, so it adds no SSRF surface.

## 5. Matching rules

`matchJobTitle(jobTitle, wantedTitle)` is a pure function returning
`{ matched, score, reason, matcherVersion }`. Both titles are normalised, then must be **equal as a whole**.
A title that merely contains the wanted title does not match.

1. Lower-case; normalise Unicode, `&`, punctuation and spaces. `C++`, `C#` and `.NET` are preserved.
2. Expand abbreviations: Sr and Snr, Jr, Eng, Dev, QA.
3. Join split words: front-end, back end, full-stack, dev ops.
4. Treat as equal: plurals; intern and internship; "software engineering intern" and "software engineer intern".
5. Remove labels that do not describe the role: remote, hybrid, contract, full-time, pay, and known locations.
6. Allow a seniority word (intern, trainee, junior, associate, senior, lead, principal) at either end.

| Wanted title | Job title | Match | Why |
| --- | --- | --- | --- |
| Software Engineer Intern | Internship - Software Engineer | Yes | Rules 4 and 6 |
| Software Engineer Intern | Software Engineering Internship | Yes | Rule 4 |
| Frontend Developer | Front-End Developer (Flex-Time) (Remote/Global) | Yes | Rules 3 and 5 |
| QA Engineer | Quality Assurance Engineer | Yes | Rule 2 |
| Senior Software Engineer | Senior Software Engineer, Remote - Contract | Yes | Rule 5 |
| Software Engineer | Senior Software Engineer | No | Different seniority |
| Software Engineer | Software Engineer - Java / .NET | No | Specialisation is meaningful |
| Software Engineer | Full-Stack Software Engineer | No | Different role |
| Frontend Developer | Frontend Engineer | No | Engineer and developer stay distinct |
| Business Analyst | Business Analyst / Associate Business Analyst | No | Combined posting |
| Sales Manager | Assistant Sales Manager | No | "Assistant" is part of the role |

I compared rules on 653 live listings using 14 common titles. Case, punctuation, Sr/Jr and plural handling alone
found **19** matches. The rules above found **28**. The nine extra titles were all the same role written differently.

**Expected volume is low.** ITPro.lk gave 13 matches for all 14 titles across about 11 days. Many users will see
zero to three new jobs on a typical day, not 10 to 20. The page must explain this and suggest adding titles.

### Email extraction

`extractApplicationEmail(text)` returns one address or `null`. An email's presence is not enough: in the remote
sources, most were for privacy or disability requests.

- **Accept** only with nearby application wording, such as "send your CV", "apply" or "email your resume".
- **Reject** no-reply, privacy, legal, support, accommodation and placeholder addresses, or nearby wording about them.
- Decode `&#64;` and `name [at] company [dot] com`. With several candidates, keep the strongest; on a tie, return `null`.
- Free-mail addresses such as Gmail are kept but flagged, so the page can advise checking the employer.

## 6. Scheduler

### 6.1 The current cron is not running every 5 minutes

The workflow is set to `*/5 * * * *`, but GitHub delays or drops most runs. The last 300 runs show:

| Period | Runs per day |
| --- | --- |
| October 2026 | 5.5 |
| November 2026 | 3.6 |
| December 2026, to the 14th | 1.9 |

The median gap was **5 hours 10 minutes** and the longest was **26 hours**. A user choosing 08:00 could get results
that evening. **This already delays scheduled emails in production.**

| Option | Assessment |
| --- | --- |
| **cron-job.org (recommended)** | Free, as often as every minute, custom headers, failure alerts. Needs an account holding `CRON_SECRET`. Calls time out after 30 seconds. |
| Cloudflare Workers Cron | Also suitable, but adds a small service to deploy and maintain. |
| Vercel Cron | Once per day on Hobby; suitable only with a paid plan. |
| GitHub Actions only | No new service, but the chosen time would be a rough guide. |

This pull request points the new trigger at `/api/cron/job-matches` only. The scheduled-email route has no atomic
claim, so overlapping calls could send an email twice. It should get a claim before it moves to the faster trigger.
That is a separate fix.

### 6.2 Claiming and processing

1. Check `CRON_SECRET`. If it is missing from the environment, refuse every request, as today.
2. Claim one user with `findOneAndUpdate`: enabled, `nextRunAt <= now`, and no live lease. Set a 2-minute lease.
3. Insert the run document. The unique `{ userId, runKey }` index is the second guard against two runs in one day.
4. Run the pipeline. Writing matches is an upsert, so repeating a step is harmless.
5. Set the next `nextRunAt` and clear the lease, only if the lease ID is still ours.
6. Repeat until no user is due, 25 users are done, or 15 seconds have passed.

The route stops by 20 seconds, inside the 30-second trigger limit. `maxDuration` stays at 60, as in the current
cron route. Each source request times out after 6 seconds.

**When time runs out mid-user,** the lease is released and the run is `deferred`, without using a retry. Finished
queries are already cached, so the next tick continues quickly. "Run now" uses the same code with a 50-second budget.

### 6.3 Failure and retry

- One source fails: save the other's results and mark the run `partial`.
- All sources fail: retry after 10, then 30 minutes. After the third failure, mark it `failed` and wait for tomorrow.
- HTTP 429: respect `Retry-After` and skip that source for the rest of the tick.
- Server crash: the lease expires and the next tick takes over.
- Trigger outage: run once when it returns. Missed days are not replayed.

### 6.4 Time zones and DST

`computeNextRunAt({ runAtLocal, timeZone, now, lastScheduledRunAt })` is a pure function. It uses
`@internationalized/date`, which is already installed. I checked its behaviour for these cases:

| Case | Result |
| --- | --- |
| 08:00 in Asia/Colombo | 02:30 UTC |
| 02:30 skipped by DST (New York, 14 March 2027) | Runs at 03:30 local |
| 01:30 occurs twice (New York, 1 November 2026) | Runs once, at the first |
| User changes the time after today's run | Next run is tomorrow |

### 6.5 Load

Cost depends on distinct titles, not users: 500 users sharing 60 titles need about 60 searches per source each day,
plus extra pages and details for matches. If 100 users choose 08:00, 25 users per tick finish within about 20
minutes when the cache is warm. Concurrency can be added later without changing the data model.

## 7. UI and Send Email integration

A **Job Matches** item is added to the sidebar after Send Email, at `/job-matches`. This touches `PageType`,
`PAGE_ROUTES`, `middleware.ts`, `Dashboard.tsx` and `app-sidebar.tsx`. It uses existing cards, toasts and motion presets.

| State | Content |
| --- | --- |
| First visit | Short explanation and the preferences form |
| Results | Today's matches, then earlier days; filters for New, Viewed, Applied, Dismissed |
| No matches | "No new full matches today", sources searched, and a link to edit titles |
| Failed or partial | What failed, when it retries, and any results that were found |
| Loading | Skeleton cards |

**Job card:** title, company, location or Remote, salary if given, type, posted date, linked source, and actions.

| Available | Main button |
| --- | --- |
| Application email, and source allows email | **Send application** |
| Apply link | **Apply on site**, then an optional "Mark as applied" |
| Company website only | **Company website** |

**Preferences panel:** reorderable titles, filters, 10/15/20, time, timezone (detected from the browser), on/off,
digest toggle, **Run now**.

### Prefill

1. The page stores a small payload in `sessionStorage` as `jobMatchPrefill:<uid>` and opens Send Email. This follows
   the existing `scheduledEmailCopy` pattern.
2. Send Email fills recipient, company, position, job URL and description, and starts with a clean body and subject.
3. It suggests a template: a role-targeted one whose `roleTarget` matches, otherwise the entry-level template for
   intern roles, otherwise the user's current choice. It suggests the resume profile whose name best fits the role,
   otherwise the default. The user can change both.
4. A removable "Applying to X at Y" chip shows the link to the match.
5. After a successful Gmail send, the match becomes `applied` and links to History. After scheduling, the card shows
   **Scheduled** until the email is sent. Outlook sends cannot be confirmed, so the user marks those manually.

Nothing is sent automatically. The existing preview and confirm step is unchanged.

**Digest:** off by default. It uses `getValidAccessTokenForUser()` and `sendGmailMessage()` and goes only to the
user's own address. If the Google connection has expired, the run still succeeds and the page asks them to reconnect.

## 8. Security, risks and trade-offs

**Security**

- Validate every body and query with `zod`. Match object IDs and `userId` together in every query.
- Convert external HTML to plain text on the server. Never render it. Accept only `http` and `https` links.
- Extracted emails must pass a strict pattern with no line breaks, because they become a Gmail `To` header.
- Log run IDs, counts and error codes only, never titles, addresses or tokens.
- `HIMALAYAS_API_KEY` is optional and server-only. **No new environment variable is required.**

| Risk | Mitigation |
| --- | --- |
| Few matches per day | Clear empty state; store score and matcher version so looser matching can come later |
| Most jobs have no application email | Expected: only ITPro.lk supplies them, in about 18% of jobs. Site links cover the rest |
| ITPro.lk changes or withdraws its API | Adapter isolation, schema checks, partial results, and confirming use with them |
| Wrong email extracted | Strict context rules, and the user reviews the recipient before sending |
| Fraudulent postings | Show the source and flag free-mail addresses |
| Conflict with current Send Email work | `SendEmail.tsx` also has uncommitted changes on `feat/support-contact-links-toggle`; merge that first |

**Trade-offs:** results cached by UTC date can miss a job posted later that day, which appears the next day. Offsetting
this would cost more API calls. Word-order tolerance is limited to seniority words to avoid false matches.

**Open question:** should the first release include Jobicy for more remote jobs? It adds listings but, in the sample,
no useful application emails. I recommend waiting for real usage data.

## 9. Implementation plan

Each step is one commit with its tests, on `feat/daily-job-matches`.

1. `test: add vitest and run tests in CI`
2. `feat: add job title normalisation and matching`
3. `feat: add application email extraction and job dedupe hashing`
4. `feat: add timezone-safe next run calculation`
5. `feat: add job match collections, indexes and validation`
6. `feat: add ITPro.lk and Himalayas job sources` with recorded, trimmed fixtures
7. `feat: add shared job cache and match runner`
8. `feat: add job match cron route` with lease, batching, retry and idempotency tests
9. `feat: add job preference and match API routes`
10. `feat: add job matches page and navigation`
11. `feat: prefill Send Email from a job match` including applied status for scheduled sends
12. `feat: add optional daily match digest`
13. `fix: delete and export all account data on the server`
14. `chore: add job match cron workflow`
15. `docs: document daily job matches` across the README and guides, plus the old clone URL

**Before the pull request:** lint, type-check, tests and `next build` pass. Tests never call live APIs. Cron tests use
`mongodb-memory-server`, so the atomic claim and unique indexes are tested against a real MongoDB engine.

**Rollout:** merge after your confirmation, create the cron-job.org job, run it for your own account for a few days,
then announce it. Nothing runs for a user until they turn it on. To stop it, pause the trigger.

## References

- ITPro.lk: [developer API](https://itpro.lk/developer/), [API spec](https://itpro.lk/api/docs/itpro-api-docs.json), [terms](https://itpro.lk/terms-of-use/)
- Himalayas: [API docs](https://himalayas.app/docs/remote-jobs-api), [API terms](https://himalayas.app/terms#api)
- [Adzuna terms](https://developer.adzuna.com/docs/terms_of_service), [Remotive API terms](https://github.com/remotive-com/remote-jobs-api), [Arbeitnow API](https://www.arbeitnow.com/api/job-board-api), [Jobicy API](https://jobi.cy/apidocs), [JSearch](https://www.openwebninja.com/api/jsearch)
- [cron-job.org FAQ](https://cron-job.org/en/faq/), [Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Vercel function duration](https://vercel.com/docs/functions/configuring-functions/duration)
- [Azure DocumentDB feature compatibility](https://learn.microsoft.com/en-us/azure/documentdb/compatibility-query-language)
