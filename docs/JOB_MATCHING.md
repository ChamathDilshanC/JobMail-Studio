# Daily Job Matches

**Status:** built as described here. Source terms, API behaviour and yields were checked on 15 December 2026.
**Setup:** see [DEPLOYMENT.md](../DEPLOYMENT.md#daily-job-matches) for the trigger and the source switches.

Each user saves a list of job titles, a search region and a daily time. Once a day, JobMail Studio searches
permitted job sources, keeps only full title matches the user has not seen before, and shows them on a **Job
Matches** page. Matches with an application email open the existing Send Email page, already filled in.

## Decisions

| # | Decision |
| --- | --- |
| D1 | cron-job.org calls the job every 5 minutes. GitHub Actions stays as a backup. Claims make double triggers harmless. |
| D2 | ITPro.lk and Himalayas are the base sources, chosen by search region. |
| D3 | A match is a full title match after normalisation. Seniority must be the same (section 5). |
| D4 | Account deletion covers every collection and reports failure if anything is left (section 3.3). |
| D5 | `zod` validates input. `vitest` and `mongodb-memory-server` run the tests. |
| N1 | Intern.lk: read its official RSS feed only. It is **switched off** until Intern.lk confirms our use, because its terms also forbid scraping and bulk export. |
| N2 | Jobicy is the second global source. Its API terms were checked and fit our use (section 4.4). |
| N3 | The same title at the same company is one job, even if the cities differ. Every location and link is kept and shown (section 2.1). |
| N4 | At most 5 countries per user, because Himalayas needs one request per title and country. |
| N5 | Global means **remote jobs only** in the first version, and the page says so. On-site jobs abroad are on the roadmap. |

## 1. Flow

```mermaid
flowchart TB
    Prefs[User saves titles, region, filters, limit, time and timezone]
    Next[(job_preferences.nextRunAt in UTC)]
    Tick[cron-job.org every 5 min<br/>GitHub Actions as backup]
    Route["/api/cron/job-matches<br/>CRON_SECRET check"]
    Claim{Atomic claim<br/>of one due user}
    Pick[Pick sources for the region<br/>skip any switched off]
    Cache{Result in<br/>job_cache today?}
    Sources[JobSource adapters<br/>LK and GLOBAL]
    Norm[Normalise to NormalizedJob<br/>extract application email]
    Match[matchJobTitle, region and filters]
    Dedupe[Merge the same job across sites<br/>drop jobs this user has seen]
    Store[(job_matches and job_match_runs)]
    UI[Job Matches page]
    Links[Also search on: link-out buttons]
    Digest[Optional digest through Gmail helper]
    Send[Existing Send Email page, prefilled]
    History[(email_history)]

    Prefs --> Next
    Tick --> Route --> Claim
    Next --> Claim
    Claim --> Pick --> Cache
    Cache -- no --> Sources --> Norm --> Match
    Cache -- yes --> Match
    Match --> Dedupe --> Store
    Store --> UI
    Links --- UI
    Store --> Digest
    UI --> Send --> History
    History -. marks match applied .-> Store
```

## 2. Data model

The database is an Azure Cosmos DB for MongoDB **vCore** cluster (now named Azure DocumentDB). It is billed by
cluster size, not per request, so there is no RU cost to manage. The goals are small documents and indexed
queries. TTL and unique indexes and `findAndModify` are all supported.

Names use snake_case to match `email_history` and `scheduled_emails`. Indexes are created through the existing
`ensureIndexes` pattern, in `lib/jobs/collections.ts`. They are created on first use, while the collections are
empty, so there is no migration to run.

### `job_preferences`: one document per user

| Field | Notes |
| --- | --- |
| `userId` | Google `sub` from the verified session |
| `titles` | `[{ id, label, normalized }]`, 1 to 10 entries in user order, 2 to 80 characters, no duplicates after normalisation |
| `region` | `LK` (default) or `GLOBAL` |
| `globalScope`, `countries` | Used when `region` is `GLOBAL`. `globalScope` is `anywhere` or `countries`; `countries` holds 1 to 5 ISO-2 codes, sorted, and is empty for `anywhere` |
| `filters` | `{ location?: string, remoteOnly: boolean, jobTypes: JobType[] }` |
| `resultLimit` | `10`, `15` or `20`, enforced by the API schema and again by the runner |
| `enabled`, `runAtLocal`, `timeZone` | Toggle, `"HH:mm"`, IANA zone |
| `nextRunAt` | UTC date; `null` when disabled |
| `lastScheduledRunAt`, `lastManualRunAt` | Daily guard and "Run now" rate limit |
| `lease` | `{ id, until }` or `null` |
| `attempts`, `ticks`, `retryAt`, `lastError` | Progress of the current daily run: failed attempts, cron calls used, when to continue, and a short error code |
| `digestEnabled`, `digestEmail` | Off by default; the address comes from the verified session, never from the request body |

Indexes: unique `{ userId: 1 }`; `{ enabled: 1, nextRunAt: 1 }`.

### `job_sources`: source switches, editable without a deploy

`_id`, `enabled`, `reason`, `nextRequestAt`, `updatedAt`. The `_id` is a source ID such as `jobicy`, or `link:<site>`
for a link-out button such as `link:topjobs`.

- The code supplies defaults and creates missing documents. It never overwrites a switch that was changed by hand.
- The runner reads the switches at the start of every tick, so a change takes effect at the next tick.
- To stop a source, set `enabled: false` in the database. [DEPLOYMENT.md](../DEPLOYMENT.md#switch-a-source-on-or-off)
  has the exact command.
- A disabled source is neither called nor read from cache. Runs record it as `skipped`.
- `nextRequestAt` is claimed atomically, so overlapping runs still respect the gap between requests to one site.

### `job_cache`: shared source results

`key`, `source`, `status` (`fetching | ready`), `claimId`, `claimedAt`, `jobs: NormalizedJob[]`, `cursor`, `fetchedAt`,
`expireAt`.

The key is a SHA-256 hash of the source, the request, the UTC date and the page number. Entries are kept for 36 hours.

| Source | The request part of the key |
| --- | --- |
| ITPro.lk, Intern.lk, Jobicy | Fixed, because the same list serves every user |
| Himalayas | Normalised title and country (or worldwide) |

Each page has its own entry, so loading a long list can continue in a later tick.

A user with three countries uses three entries per title. Each entry can then be shared with anyone who picked
that country, whatever else they picked.

The run that first inserts a key fetches the data. Any other run sees `fetching` and waits briefly, then leaves the
work for a later tick, so each site receives a query once per day. A failed fetch removes its entry. A fetch that has
not finished after 60 seconds belongs to a run that stopped, so another run takes it over.

Indexes: unique `{ key: 1 }`; TTL on `{ expireAt: 1 }`.

### `job_match_runs`: one document per run

`userId`, `runKey` (`2026-12-16` for scheduled runs, `manual:<timestamp>` for manual ones), `trigger`, `region`,
`countries`, `status` (`running | deferred | success | partial | failed`), `startedAt`, `finishedAt`, `durationMs`,
`errorCode`, `digest` (`sending | sent | failed | reconnect`, only when a digest is due), `expireAt`, and `counts` (`fetched`, `matched`, `merged`, `alreadySeen`, `stored`).

**Per-source statistics** are stored on every run:
`sources: [{ id, status, requests, cacheHits, fetched, matched, stored, ms, errorCode?, httpStatus? }]`, where `status` is
`ok`, `cached`, `failed` or `skipped`. `truncated` is added when a page limit cut a list short.

Indexes: unique `{ userId: 1, runKey: 1 }`; `{ userId: 1, startedAt: -1 }`; TTL after 30 days.

### `job_matches`: one document per user and job

| Group | Fields |
| --- | --- |
| Identity | `userId`, `runId`, `jobHash`, `urlKeys` |
| Portals | `sources: [{ id, jobId, url, location, closesAt, closedAt, firstSeenAt, checkedAt }]`, one entry for each posting found |
| Job | `title`, `company`, `jobType`, `postedAt`, `closesAt`, `closedAt`, `salary: { min, max, currency, period } \| null` |
| Place | `location` (display text), `countries` (ISO-2), `worldwide`, `isRemote`, `region` |
| Contact | `applyUrl`, `companyWebsite`, `applicationEmail`, `emailSource`, `emailIsPersonal` |
| Text | `excerpt` (300 characters), `description` (plain text, 8,000 characters, stored only when there is an application email) |
| Match | `matchedTitle`, `matchScore` (100 for now), `matchReason` (`exact` or `normalized`), `matcherVersion` |
| State | `status`, `viewedAt`, `appliedAt`, `appliedVia` (`email` or `site`), `emailHistoryId`, `scheduledEmailId`, `createdAt`, `expireAt` |

Indexes: unique `{ userId: 1, jobHash: 1 }`; `{ userId: 1, createdAt: -1 }`;
`{ userId: 1, status: 1, createdAt: -1 }`; `{ userId: 1, urlKeys: 1 }`; `{ "sources.id": 1, "sources.checkedAt": 1 }`;
TTL on `{ expireAt: 1 }`.

### 2.1 Deduplication across sites

`jobHash` is SHA-256 of the normalised title and normalised company. Company names lose suffixes such as
`(Pvt) Ltd`, `PLC` and `Inc`. `urlKeys` holds each posting URL without tracking parameters.

- **Same run:** jobs with the same hash or URL become one match that lists every portal and location.
- **Later run:** if the user already has the job, the new posting is added to it. Its status does not change and it
  does not return as new.
- **Limit:** deduplication happens **before** the 10, 15 or 20 limit, so seen jobs do not use up slots.
- **No company name:** the job is compared by URL only, so unrelated jobs are not merged.

Location is left out of the hash because sites describe it differently, such as "Colombo", "Island-wide" or "Sri
Lanka". The cost: if a company advertises the same title in two cities, the user sees one match with both links. If
the second opening is found on a later day, it joins the earlier match and is not announced as new. The job card
always shows **every** location with its own link (section 7).

**Retention.** Matches expire after 90 days. If a job is still live when a later run finds it again, its expiry
moves forward, so it does not return as new.

**Closed jobs.** A job past `closesAt`, or reported closed by its source, leaves the active list, as the Himalayas
and Jobicy terms require. If the user already applied or has an email scheduled, it stays in their list marked "No
longer available". Once a day, spare time in a tick is used to check saved Jobicy jobs with its batch status endpoint,
up to 100 IDs per request. A job found on several sites closes only when every posting has closed.

### Change to existing collections

`scheduled_emails` has an optional `jobMatchId`, so the existing cron marks a match applied when a scheduled email is
actually sent. If that email is cancelled, deleted or fails, the match is open again. No migration is needed.

## 3. API

User routes call `requireOwner()` from `lib/session.ts` and take `userId` only from the verified session.
Errors keep the current `{ error: string }` shape.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/job-preferences` | none | `{ preferences, saved }`, with defaults and `saved: false` if never saved |
| `PUT /api/job-preferences` | titles, `region`, `globalScope`, `countries`, filters, `resultLimit`, `enabled`, `runAtLocal`, `timeZone`, `digestEnabled` | `{ preferences }` including `nextRunAt`; `400` if invalid |
| `GET /api/job-sources` | `?region=` | `{ integrated: [{ id, label, homepage }], linkOuts: [id] }`, without sources that are switched off |
| `GET /api/job-matches` | `?status=&region=&runId=&cursor=&limit=` | `{ matches, counts, nextCursor }`, with `counts` per status |
| `GET /api/job-matches/runs` | `?limit=` (up to 30) | `{ runs }` |
| `PATCH /api/job-matches/[id]` | `{ status, emailHistoryId?, appliedVia? }` | `{ match }`; `404` if not the user's |
| `POST /api/job-matches/run` | none | `{ run }`; `400` without saved titles; `409` while a search is running; `429` with `Retry-After` within an hour of the last manual run |
| `GET` or `POST /api/cron/job-matches` | `Authorization: Bearer <CRON_SECRET>` | `{ claimed, succeeded, failed, deferred }` |
| `GET /api/account/export` | none | The whole data export, with the lists `jobPreferences`, `jobMatches` and `jobMatchRuns` (section 3.3) |
| `DELETE /api/account` | none | `{ success, deleted, googleAccessRevoked }`; `500` with `{ success: false, remaining, error }` if anything is left |

### 3.1 Example

```json
PUT /api/job-preferences
{
  "titles": ["Software Engineer Intern", "Frontend Developer"],
  "region": "GLOBAL",
  "globalScope": "countries",
  "countries": ["DE", "SG"],
  "filters": { "remoteOnly": false, "jobTypes": ["internship", "full-time"] },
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
`saveEmailToHistory()` returns the new record's ID, so the page can link it.

### 3.3 Export and deletion

The data export on the Profile page includes all resume profiles, emails, scheduled emails, cover letters, job
preferences, matches and runs. It leaves out internal fields, attached files and the full job descriptions. The
response is streamed, so its size does not depend on the platform's response limit.

**Delete Account** uses one authenticated server route, `DELETE /api/account`, which clears:

| General | Job matches |
| --- | --- |
| `resumes`, `resume_cv_files`, `cover_letters`, `email_history`, `scheduled_emails`, `devresume_connections`, `google_auth_tokens` | `job_preferences`, `job_matches`, `job_match_runs` |

`job_cache` and `job_sources` hold no user data.

1. Revoke the app's access at Google, while the stored token still exists. If this fails, continue, and tell the user
   where to remove the access.
2. Delete `job_preferences` and `scheduled_emails` first, so no new work starts.
3. Delete the other collections. One failure does not stop the rest.
4. Count what remains in **every** collection. If anything is left, return `500` with
   `{ success: false, remaining: [...] }`, keep the user signed in, and show a retry message.
5. Only when nothing is left, clear the session cookie and browser data, then confirm.

A run in progress checks its lease before writing, and checks once more afterwards, so it leaves nothing behind when
the account is deleted meanwhile.

All user collections are listed in `lib/account.ts`, used by both the route and its test. `devresume_connections`
identifies the owner by `jobmailUserId`, not `userId`, so the list records the owner field for each collection.

## 4. Job sources

### 4.1 Search region

| Region | Automatic sources | Which jobs qualify |
| --- | --- | --- |
| **Sri Lanka** | ITPro.lk, Intern.lk (when switched on), Himalayas, Jobicy | Every job from a Sri Lankan site. From global sources, only jobs open to Sri Lanka or worldwide |
| **Global (remote jobs only): countries** | Himalayas, Jobicy | Jobs open to a chosen country, or worldwide |
| **Global (remote jobs only): Anywhere** | Himalayas, Jobicy | Jobs open worldwide |

Region filtering uses only each source's structured location: `locationRestrictions` for Himalayas, `jobGeo` for
Jobicy, and the site's own country for Sri Lankan sites. It never guesses from the title or description. Jobicy
also uses area names such as "Europe", so a fixed table maps them to countries. A value the table does not know
matches no country.

**Jobicy adds little for Sri Lanka.** Its list of 55 locations does not include Sri Lanka, so only its "Anywhere"
jobs qualify: 2 of the 100 newest. "APAC" does not say which countries it covers, so it is not counted as Sri Lanka.
Jobicy is mainly useful for Global users who choose countries such as the USA, UK, Canada or Singapore.

**Global currently means remote jobs.** Neither global source lists ordinary on-site jobs, and the broader APIs
do not suit us (section 4.3). The page says this wherever Global is chosen (section 7).

### 4.2 Sri Lankan sites and LinkedIn

A site is fetched automatically only if it has an API or feed, or if its terms and `robots.txt` clearly allow it.

| Site | API or feed | Terms and `robots.txt` | Fields available | Stable job URLs | Decision |
| --- | --- | --- | --- | --- | --- |
| **ITPro.lk** | Documented REST API, no key; RSS | API promoted for bots and widgets. Terms set no API rules. `robots.txt` asks for a 10-second delay | Title, company, location, type, date, URL, website (94 of 100), description, application email (18 of 100). No salary | Yes | **Integrated** |
| **Intern.lk** | Official RSS, 200 newest jobs, about 1.5 days | `robots.txt` allows the feed. Terms forbid scraping, bulk export and resale | Title, company, district, date, URL, short description. No salary or email | Yes | **Integrated, RSS only.** Off until they confirm (N1) |
| **LinkedIn** | None used | Not fetched, by project rule. LinkedIn does not permit scraping or automated tools | Not assessed | Not assessed | **Link-out** |
| **TopJobs.lk** | None found. The sitemap says RSS links were removed | No `robots.txt` or terms page found. "All Rights Reserved" | Not assessed | Not confirmed | **Link-out** |
| **XpressJobs.lk** (xpress.jobs) | None documented; sitemap only | `robots.txt` allows all, but terms forbid crawling, scraping and republishing | Not assessed; pages need JavaScript | Yes | **Link-out** |
| **Rooster.jobs** | None found | Terms forbid access except through supported public interfaces | Not assessed | Not assessed | **Link-out** |
| **ikmanJOBS** | None documented; sitemaps only | Terms forbid copying or storing content without written permission. `robots.txt` blocks search URLs for general bots | Not assessed | Not assessed | **Link-out** |
| **DreamJobs.lk** | None found | `robots.txt` allows all, but terms forbid robots and scraping without written consent | Not assessed | Not assessed | **Link-out** |
| **Finders.lk** | None found | `robots.txt` allows all. No terms page found, so permission is unclear | Job page data, including salary. No email | Yes | **Link-out** |
| **Jobster.lk** | No documented jobs API; sitemap of about 140 jobs | Terms forbid bots and scraping except through documented APIs | Job page data | Yes | **Link-out** |
| **TrackerJob.com** | None found | `robots.txt` allows all. No terms page found | Title, company, location, salary fields, date | Not found | **Excluded.** No feed, clear permission or search URL; the listings checked were from June and July 2025 |

"Not assessed" means the terms or missing feed had already settled the decision.

### 4.3 Global sources

I requested real listings from the open APIs and looked for application emails in the descriptions.

| Source | Sample | Application emails | Decision |
| --- | --- | --- | --- |
| **Himalayas** | 103 results for 3 titles; 26 with salary | None | **Integrated** |
| **Jobicy** | 50 jobs for emails; 100 newest for coverage, 48 with salary | 10 of 50 contain an address; none looked like an application address | **Integrated.** Terms checked and they fit (section 4.4) |
| Remote OK | 100 latest | At most 1 | Excluded for now: adds little beyond the two above |
| Arbeitnow | 300 jobs, mostly Germany | None | Excluded: commercial use needs a paid agreement |
| Remotive | 12 results | 2 | Excluded: terms forbid collecting sign-ups to show listings, and our app requires sign-in |
| Adzuna | No listings retrieved, needs a key | Not checked | Excluded: the free tier is for evaluation, revenue use needs a licence, and contacting content providers breaches its terms |
| JSearch | Not called, needs a key | Not checked | Excluded: it resells LinkedIn, Indeed and Glassdoor listings, which this project rules out |
| Greenhouse, Lever | One company per request | Not checked | Later, with a curated company list |

### 4.4 How each source is called

| Source | Requests | Conditions built in |
| --- | --- | --- |
| ITPro.lk | One request per day for the 100 newest jobs. The list already includes descriptions, companies and websites | At least 10 seconds between requests; visible source link |
| Intern.lk | One feed request per day, when switched on. Never job pages or undocumented endpoints | Links to the Intern.lk page; visible source link |
| Himalayas | One search per title and country per day, 20 jobs per page. A second page only if the first reaches back less than 7 days | Every Apply action uses its `applicationLink`; visible credit; no passing to third parties; expired jobs removed |
| Jobicy | One list per day, read in pages of 100 until it reaches jobs older than 30 hours, at most 10 pages. One status check per 100 saved jobs | Clear credit with a direct link; every Apply action goes to the job URL in the feed; closed jobs leave the active list; no calls in minute 00 of an hour |

**Jobicy terms, checked on 15 December 2026.** Section 4.7 of its terms says the API rules take priority over its
general copyright clauses for data from the API.

| Topic | What the terms say | Effect on us |
| --- | --- | --- |
| Use by job apps | Job boards, aggregators, career tools, commercial products and automated job matching are allowed without approval | Fits |
| Attribution | Credit Jobicy clearly as the original source. Never present its jobs as our own | "Source: Jobicy", with a link, on every card and in the digest |
| Link-back | Apply links from the free API must go to the job page on Jobicy | **Apply on site** opens the feed's `url` unchanged. No email applications |
| Rate limit | 30 requests per second per IP address. Cache responses, and obey `Retry-After` on HTTP 429 | We make a few requests per day |
| Timing | Avoid minute 00 of each hour. Check job status hourly or less often | Calls wait for the next tick; status is checked once a day |
| Storage | Allowed without a time limit if closed jobs are marked and leave active lists | Covered in section 2.1 |
| Coverage | Jobs from the last 7 days, shown after a 3-hour delay | Daily reading is enough |
| Changes | Jobicy may change its terms, limits or access | The source can be switched off without a deploy |

The 100 newest Jobicy jobs covered only about 6 hours, so one page a day would miss most of them. If the 10-page
limit is ever reached, the run statistics record it. Jobicy also offers paid direct links and referral links. We use
neither.

**ITPro.lk needs one request a day.** The first version of this design planned about 11: the list, then single job pages
for descriptions. The list turned out to include descriptions, companies and websites, so no job page is requested.

**Whole lists are better than title searches where a source allows them.** All users share one ITPro.lk list, so
its traffic does not grow with the number of titles. The same matcher then runs on every source. ITPro.lk lists
about 9 new jobs a day, so the 100 newest cover about 11 days.

Every request sends `User-Agent: JobMailStudio/1.0 (+https://www.jobemail.me)` and times out after 6 seconds. After
an error, the source is left alone for 60 seconds, or for as long as its `Retry-After` header asks.

Both cron-job.org jobs can still run every 5 minutes, because the adapter itself avoids minute 00 for Jobicy.

ITPro.lk publishes no explicit reuse licence, so the project owner is contacting them, and Intern.lk, directly.

### 4.5 Link-out sites

"Also search on" buttons open the site's own search page in a new tab. Our server never contacts these sites.

| Site | Region | Address opened | Title prefilled |
| --- | --- | --- | --- |
| LinkedIn | Both | `https://www.linkedin.com/jobs/search/?keywords={title}&location={country}` | Expected; not fetched, so check by hand |
| XpressJobs | LK | `https://xpress.jobs/jobs?KeyWord={title}&page=1` | Yes; parameter taken from the site's own code |
| ikmanJOBS | LK | `https://ikman.lk/en/ads/sri-lanka/jobs?query={title}` | Yes |
| DreamJobs.lk | LK | `https://dreamjobs.lk/search?q={title}` | Yes |
| Finders.lk | LK | `https://finders.lk/keyword-search?keyword_data={title}` | Yes |
| TopJobs.lk | LK | Home page | No, its search form does not support a link |
| Rooster.jobs, Jobster.lk | LK | Home page | No search address confirmed |

The addresses are built in `lib/jobs/linkOuts.ts` and covered by tests. Check the buttons by hand when a site changes
its search page. Do not check them with a script, because most of these sites forbid automated access.

### 4.6 Adapter contract

```ts
interface JobSource {
  id: JobSourceId;
  label: string;
  homepage: string;
  region: 'LK' | 'GLOBAL';
  enabledByDefault: boolean;
  allowsEmailApply: boolean;
  minRequestGapMs: number;
  avoidsMinuteZero?: boolean;
  /** The lists or searches this source needs for a user's search. */
  plan(search: JobSearch): SourceRequest[];
}

interface SourceRequest {
  key: string; // everything that changes the result, for the cache
  maxPages: number;
  maxAgeMs?: number; // stop paging once a page reaches jobs this old
  fetchPage(cursor: string | null, signal: AbortSignal): Promise<SourcePage>;
}
```

An adapter only describes its requests and converts the answers. Caching, request gaps, timeouts, paging and
statistics live in `lib/jobs/collect.ts`, so every source follows the same rules. To add a source, write an adapter in
`lib/jobs/sources/`, add it to `JOB_SOURCES`, and record its terms in this document.

`allowsEmailApply` is `true` only for ITPro.lk. When one job appears on several sites, **Send application** appears
only if the address came from a source that allows it. Link-out sites are plain data with no adapter.

The server contacts only these four fixed hosts. It does not fetch posting pages, so it adds no SSRF surface.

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
| Software Engineer Intern | Software Engineer | No | Different seniority |
| Software Engineer | Senior Software Engineer | No | Different seniority |
| Senior Software Engineer | Software Engineer | No | Different seniority |
| Software Engineer | Associate Software Engineer | No | Different seniority |
| Associate Software Engineer | Software Engineer | No | Different seniority |
| Software Engineer | Junior Software Engineer | No | Different seniority |
| Software Engineer | Software Engineer - Java / .NET | No | Specialisation is meaningful |
| Software Engineer | Full-Stack Software Engineer | No | Different role |
| Frontend Developer | Frontend Engineer | No | Engineer and developer stay distinct |
| Business Analyst | Business Analyst / Associate Business Analyst | No | Combined posting |
| Sales Manager | Assistant Sales Manager | No | "Assistant" is part of the role |

Every row is a test case.

On 653 live listings and 14 common titles, handling only case, punctuation, Sr/Jr and plurals found **19** matches. The
rules above found **28**, and the nine extra titles were all the same role written differently. A second check on 440
listings and 18 titles found 19 matches, all correct.

**Expected volume is low.** ITPro.lk gave 13 matches for all 14 titles across about 11 days. Many users will see
zero to three new jobs on a typical day, not 10 to 20. The page explains this and suggests adding titles.

### Email extraction

`extractApplicationEmail(text)` returns one address or `null`. An email's presence is not enough: in the remote
sources, most were for privacy or disability requests.

- **Accept** only with nearby application wording, such as "send your CV", "apply" or "email your resume".
- **Reject** no-reply, privacy, legal, support, accommodation and placeholder addresses, or nearby wording about them.
- Decode `&#64;` and `name [at] company [dot] com`. With several candidates, keep the strongest; on a tie, return `null`.
- Free-mail addresses such as Gmail are kept but flagged, so the page can advise checking the employer.

## 6. Scheduler

### 6.1 Trigger

The GitHub workflow is set to `*/5 * * * *`, but GitHub delays or drops most runs. The last 300 runs averaged 5.5 a
day in October 2026, 3.6 in November and 1.9 in December, to the 14th. The median gap was **5 hours 10 minutes**
and the longest was **26 hours**. A user choosing 08:00 could get results that evening.

cron-job.org is therefore the main trigger. It is free, can run every minute, supports custom headers and sends
failure alerts. GitHub Actions stays as a backup.

[DEPLOYMENT.md](../DEPLOYMENT.md#daily-job-matches) has the setup steps.

### 6.2 Claiming and processing

1. Check `CRON_SECRET`. If it is missing from the environment, refuse every request, as today.
2. Claim one user with `findOneAndUpdate`: enabled, `nextRunAt <= now`, not waiting for a retry, and no live lease. Set
   a 2-minute lease. Users who have used the fewest ticks go first, so one long search cannot hold up everyone else.
3. Insert the run document. The unique `{ userId, runKey }` index is the second guard against two runs in one day.
4. Run the pipeline. Writing matches is an upsert, so repeating a step is harmless. Check the lease before writing.
5. Set the next `nextRunAt` and clear the lease, only if the lease ID is still ours. Then send the digest, if wanted.
6. Repeat until no user is due, 25 users are done, or 14 seconds have passed.
7. Use any time left to check which saved Jobicy jobs have closed.

If both triggers call at once, each user is claimed by only one of them, and the other finds nothing to do.

No request starts after 14 seconds, and each one times out after 6, so a tick fits inside cron-job.org's 30-second
limit. `maxDuration` is 60, as in the scheduled email route.

**When time runs out mid-user,** the lease is released and the run is `deferred`, without using a retry. Finished
queries are already cached, so the next tick continues quickly. After 36 ticks a run stores what it has. "Run now"
uses the same code with a 50-second budget and never defers.

### 6.3 Failure and retry

- One source fails: save the others' results and mark the run `partial`.
- All sources fail: retry after 10, then 30 minutes. After the third failure, mark it `failed` and wait for tomorrow.
- HTTP 429 or 503: respect `Retry-After` and skip that source until then.
- Server crash: the lease expires and the next tick takes over.
- Trigger outage: run once when it returns. Missed days are not replayed.

### 6.4 Time zones and DST

`computeNextRunAt({ runAtLocal, timeZone, now, lastScheduledRunAt })` is a pure function. It uses
`@internationalized/date`, which is already installed. Tests cover these cases:

| Case | Result |
| --- | --- |
| 08:00 in Asia/Colombo | 02:30 UTC |
| 02:30 skipped by DST (New York, 14 March 2027) | Runs at 03:30 local |
| 01:30 occurs twice (New York, 1 November 2026) | Runs once, at the first |
| User changes the time after today's run | Next run is tomorrow |

### 6.5 Load

| Source | Requests per day |
| --- | --- |
| ITPro.lk | 1, for any number of users |
| Intern.lk | 1 when switched on |
| Jobicy | About 4 to 10 list pages, plus 1 status check per 100 saved jobs |
| Himalayas | Distinct title and country pairs. 60 titles in 3 countries need about 180, against 10,000 allowed with a free key |

If 100 users choose 08:00, 25 users per tick finish within about 20 minutes when the cache is warm. Concurrency can
be added later without changing the data model.

## 7. UI and Send Email integration

The **Job Matches** page is in the sidebar after Send Email, at `/job-matches`. The page is `app/pages/JobMatches.tsx`,
and its parts are in `app/components/jobs/`.

| State | Content |
| --- | --- |
| First visit | Short explanation and the preferences form |
| Results | Today's matches, then earlier days; filters for status (New, Viewed, Applied, Dismissed) and region |
| No matches | "No new full matches today", sources searched, the "Also search on" buttons, and a link to edit titles |
| Failed or partial | What failed, when it retries, and any results that were found |
| Loading | Skeleton cards |

**Job card:** title, company, salary if given, type, posted date and actions, plus:

- **Location chips:** one for each location, such as "Colombo, Sri Lanka", "Remote: Germany" or "Remote: Worldwide".
  After three, a "+2 more" chip opens the rest.
- **Found on:** every posting, with its portal, location and own link, such as "ITPro.lk, Colombo" and "ITPro.lk,
  Kandy". A posting added on a later day appears here too.
- **Source credit** for each portal, as the Himalayas and Jobicy terms require.

| Available | Main button |
| --- | --- |
| Application email, and source allows email | **Send application** |
| Apply link | **Apply on site**, then an optional "Mark as applied" |
| Company website only | **Company website** |

**Search region** is a two-option control at the top of the preferences panel: **Sri Lanka** or **Global (remote
only)**. Global shows "Anywhere / Remote" and a searchable country list (up to 5). The "remote only" wording is used
in three places, so nobody expects on-site jobs abroad:

| Place | Text |
| --- | --- |
| Option label | **Global (remote only)** |
| Below the country list | "Shows remote jobs you can do from these countries. On-site jobs abroad are not included yet." |
| Page header and empty state | "Searching: Global, remote jobs only" |

The panel also names the sources that will be searched.

**Also search on:** a row of buttons for the region's link-out sites, with a menu to choose which saved title to
search. The row is hidden if every site is off. The label tells the user what will happen:

| Sites | Button label | Help text |
| --- | --- | --- |
| LinkedIn, XpressJobs, ikmanJOBS, DreamJobs, Finders | "Search on LinkedIn" | "Opens a search for *Software Engineer Intern*" |
| TopJobs, Rooster, Jobster | "Open TopJobs" | "Opens the home page. You will need to search there yourself." |

The help text is visible on the page, not only on hover, so it also works on phones and with screen readers.

**Preferences panel:** region, reorderable titles, filters, 10/15/20, time, timezone (detected from the browser), on/off,
digest toggle, **Run now**.

**Title suggestions** appear after two letters. They come from the Job Portal Skills API, which Your Information
already uses, plus a built-in list for titles it does not have. Because matching needs the exact level, the list also
offers Intern, Associate and Senior versions, and a typed level such as "intern soft" is applied to the titles found.
Titles that mean the same as a saved one are left out. Any other title can still be typed. The code is in
`lib/jobs/titleSuggestions.ts` and `app/components/jobs/JobTitleInput.tsx`.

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
- Build link-out addresses from fixed templates with an encoded title. Open them with `noopener noreferrer`.
- `HIMALAYAS_API_KEY` is optional and server-only. **No new environment variable is required.**

| Risk | Mitigation |
| --- | --- |
| Few matches per day | Clear empty state and link-out buttons; store score and matcher version so looser matching can come later |
| Most jobs have no application email | Expected: only ITPro.lk supplies them, in about 18% of jobs. Site links cover the rest |
| A source changes, withdraws or objects | Switch it off in the database without a deploy; adapter isolation, schema checks and partial results |
| Intern.lk feed moves faster than one read a day | It held about 1.5 days of jobs. Run statistics will show if the margin gets too small |
| Wrong email extracted | Strict context rules, and the user reviews the recipient before sending |
| Fraudulent postings | Show the source and flag free-mail addresses |

**Trade-offs:** results cached by UTC date can miss a job posted later that day, which appears the next day. Offsetting
this would cost more API calls. Word-order tolerance is limited to seniority words to avoid false matches.

## 9. Tests

| Area | What is proved |
| --- | --- |
| Title matching | Every row in section 5, including each seniority pair |
| Title suggestions | Levels, order, no repeats or saved titles, and one API request per role |
| Region | LK keeps Sri Lankan and worldwide jobs and drops other countries; chosen countries are respected; unknown areas match nothing; free text never changes the result |
| Cache key | Changes with title, region, country, filters and date; does not change with country order; two runs at once cause one request |
| Switches | A disabled source is not called or read from cache and is recorded as `skipped`; a hand-edited switch is never overwritten |
| Cross-site deduplication | The same job on two sites gives one match listing both; a later sighting adds a portal without resetting the status; every location and link is kept and returned by the API |
| Email rules | Addresses are never offered from sources that do not allow email applications |
| Adapters | Trimmed fixtures in each source's format; timeouts, `429`, bad data and the gap between requests |
| Run statistics | Every source has an entry in every run, including failed and skipped ones |
| Cron | Two triggers at once, expired leases, deferral, retries, and one scheduled run per day |
| Limits | 10, 15 and 20 are enforced on the server, and partial matches never fill empty places |
| **Account deletion** | Creates data in every collection for two users, deletes one, and confirms nothing of theirs is left and the other is untouched. A forced failure must be reported. The test also fails if code uses a collection missing from the shared list |
| Link-outs | Correct addresses for each region, with special characters encoded; home-page-only sites use the "Open" label |
| Closed jobs | Closed and expired jobs leave the active list; applied ones stay, marked as unavailable |
| Jobicy paging | Stops at old jobs, continues in a later tick, respects the page limit and avoids minute 00 |
| Digest | Sent once, only to the user's own address, only when there are new matches; an expired Google connection does not fail the run |

Tests never call live APIs. Database tests use `mongodb-memory-server`, so atomic claims and unique indexes are
tested against a real MongoDB engine.

## 10. Rollout

1. Merge. Indexes and source switches are created on first use, and no new environment variable is required.
2. Create the cron-job.org job ([DEPLOYMENT.md](../DEPLOYMENT.md#daily-job-matches)).
3. Use it with one account for a few days and check the run statistics, then announce it.

Nothing runs for a user until they turn on the daily search or press **Run now**. To stop the daily searches, pause
both triggers. To stop one site, use its switch.

**Later:** looser title matching, more sources and on-site jobs abroad are on the [roadmap](../ROADMAP.md).

## References

- ITPro.lk: [developer API](https://itpro.lk/developer/), [API spec](https://itpro.lk/api/docs/itpro-api-docs.json), [terms](https://itpro.lk/terms-of-use/)
- Intern.lk: [RSS feed](https://intern.lk/api/public/jobs.rss), [llms.txt](https://intern.lk/llms.txt), [terms](https://intern.lk/terms)
- Link-out sites: [XpressJobs terms](https://xpress.jobs/termsconditions), [Rooster terms](https://rooster.org/terms-of-service), [LinkedIn on automated tools](https://www.linkedin.com/help/linkedin/answer/a1341387)
- Himalayas: [API docs](https://himalayas.app/docs/remote-jobs-api), [API terms](https://himalayas.app/terms#api)
- [Adzuna terms](https://developer.adzuna.com/docs/terms_of_service), [Remotive API terms](https://github.com/remotive-com/remote-jobs-api), [Arbeitnow API](https://www.arbeitnow.com/api/job-board-api), [Jobicy API and fair use](https://jobicy.com/jobs-rss-feed), [Jobicy terms](https://jobicy.com/terms-and-conditions), [JSearch](https://www.openwebninja.com/api/jsearch)
- [cron-job.org FAQ](https://cron-job.org/en/faq/), [Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Vercel function duration](https://vercel.com/docs/functions/configuring-functions/duration)
- [Azure DocumentDB feature compatibility](https://learn.microsoft.com/en-us/azure/documentdb/compatibility-query-language)
