# Troubleshooting

## Google sign-in does not load

- Confirm `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is present in the environment used by the running app.
- Check that the current local or production origin is listed in the Google OAuth client settings.
- Confirm the Gmail API is enabled and the OAuth consent screen includes the required scopes.
- Restart the dev server after changing `.env.local`.

## Scheduled email fails or remains pending

- Confirm `GOOGLE_CLIENT_SECRET` and `TOKEN_ENCRYPTION_KEY` are configured in Vercel.
- Confirm `CRON_SECRET` is identical in Vercel and GitHub Actions repository secrets.
- Check the cron-job.org execution history first, then the `scheduled-email-cron.yml` runs and the Vercel function logs.
- "Delivery could not be confirmed" means the server stopped after it began sending. Check the Gmail Sent folder before sending the email again.
- A user must have completed the Google auth-code flow so a refresh token is stored.
- GitHub scheduled workflows can be hours late. If emails are late, confirm the cron-job.org job is enabled.

## Daily job matches do not arrive

- Confirm **Search every day** is on and the page shows the expected next search time and time zone.
- Check the cron-job.org execution history for `/api/cron/job-matches`. `401` means the header or secret is wrong.
- A search starts up to five minutes after the chosen time. When a site is slow, it continues at the next calls.
- If every site failed, the search is tried again after 10 and 30 minutes, then the next day.

## A job source could not be searched

The message names the source and, if it refused the request, the HTTP status. The server log has the same details.

- **HTTP 403** usually means that the site blocks requests from the hosting provider. Do not work around the block. Ask the site to allow `JobMailStudio/1.0 (+https://www.jobemail.me)`, or switch the source off; see [DEPLOYMENT.md](./DEPLOYMENT.md#switch-a-source-on-or-off).
- **HTTP 429, 503, or another 5xx** means that the site is busy or down. The next search tries again.

## Job matches are empty or fewer than expected

- Zero to three new jobs a day is normal. Only full title matches at the same level count, so add related titles.
- Jobs already shown never return as new, even after they are dismissed.
- Check the filters. A city or district hides on-site jobs elsewhere, and a job type hides jobs of other types.
- Look at the latest document in `job_match_runs`. `sources` shows what each site returned, and `skipped` means its switch is off.

## The daily match email does not arrive

- It is sent only after a daily search with new matches, not after **Run now**.
- If the page asks you to reconnect Google, sign out and sign in again.

## Resume data is missing

- Check that the correct Google user is signed in.
- Confirm the selected `profileId` and default-profile state.
- Check `MONGODB_URI` and database connectivity.
- Use the Profile export before deleting or clearing data.

## Account deletion reports an error

Some data could not be deleted, and you are still signed in. Try again. If it keeps failing, the response of `DELETE /api/account` names the collections in `remaining`.

If the account was deleted but the page says Google access could not be confirmed as removed, open <https://myaccount.google.com/connections> and remove JobMail Studio there.

## AI parsing or generation is unavailable

- Confirm `GEMINI_API_KEY` is configured server-side.
- Check the uploaded file type and size.
- Inspect the API response for upstream quota or model errors; do not expose the API key in client code or issue reports.

## Job URL auto-fill fails

- Use a publicly reachable HTTP/HTTPS job page.
- Greenhouse, Lever, Workday-style boards, and pages with JSON-LD metadata work best.
- Login-only, blocked, private-network, and JavaScript-only pages may not expose parseable details.
- The SSRF guard intentionally rejects loopback, private, and link-local destinations.

## Template skills look wrong

- Open Customize for the exact template and profile.
- Remember that template overrides are browser-local and isolated from `Your Information`.
- Use **Reset to Profile Skills** to remove that template's override.
- If testing with a fresh account/profile, clear the corresponding browser local-storage data and reload.

## Production deploy appears stale

- Check the Vercel deployment associated with the latest `main` commit.
- Confirm the `main CI` workflow passed.
- Reload without an old browser cache and check the response headers for the current deployment.
