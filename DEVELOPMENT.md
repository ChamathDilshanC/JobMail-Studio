# Development Guide

## Prerequisites

- Node.js 20 recommended (CI uses Node.js 20).
- npm.
- A MongoDB-compatible database for server routes.
- Google OAuth credentials with the Gmail API enabled.
- Gemini API access for resume parsing and AI generation.

## Setup

```bash
git clone https://github.com/ChamathDilshanC/JobMail-Studio.git
cd JobMail-Studio
npm ci
```

Copy the safe environment template:

```bash
# macOS/Linux
cp .env.local.example .env.local

# PowerShell
Copy-Item .env.local.example .env.local
```

Fill in local values without committing the file. See [README.md](./README.md) for the variable table.

## Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The client application uses the Next.js rewrite/middleware shell, so feature paths such as `/send-email` and `/your-information` are handled by the root app entry point.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server. |
| `npm run build` | Compile, lint, type-check, and generate a production build. |
| `npm start` | Serve the last successful production build. |
| `npm test` | Run the Vitest suites once. |
| `npm run lint` | Run Next.js ESLint checks independently. |
| `npx tsc --noEmit` | Run the TypeScript compiler without emitting files. |

## Working on features

- Keep server-only secrets and Google/Gemini calls in API routes or server utilities.
- Use `ResumeData` and the service types instead of duplicating profile shapes.
- Keep template skill overrides in `templateSkillsService.ts`; do not write template customizations into the main resume profile.
- Generated email HTML must remain safe to render in the preview and compatible with Gmail/Outlook clients.
- Add or update documentation when a route, environment variable, data collection, or deployment behavior changes.
- Add every new collection with user data to `lib/account.ts`, so account deletion covers it.

### Working on job matches

- The daily search runs only when the cron route is called. Locally, use **Run now**, or call the route with the `CRON_SECRET` from `.env.local`:

  ```bash
  curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/job-matches
  ```

- A local search contacts the real job sites. Results are cached in your database for the day, so repeated searches are cheap. Do not clear `job_cache` in a loop.
- Automated tests must never call a live site. Use the fixtures in `tests/fixtures/jobs/`.
- Before adding a source, read its terms and `robots.txt` and record the result in [docs/JOB_MATCHING.md](./docs/JOB_MATCHING.md#4-job-sources). Without an API, a feed, or clear permission, add a link-out button in `lib/jobs/linkOuts.ts` instead.
- When a matching rule changes, increase `MATCHER_VERSION` in `lib/jobs/matchTitle.ts` and add the title pair to its test table.

## Local data and cleanup

Browser-only preferences such as selected templates and template skill overrides are stored in local storage. Clear the relevant local-storage keys when testing a fresh profile. Do not clear shared MongoDB data from a production connection while debugging locally.
