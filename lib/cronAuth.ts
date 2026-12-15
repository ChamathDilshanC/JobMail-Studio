/** Cron routes refuse every request when the secret is not configured. */
export function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('CRON_SECRET is not configured — refusing all cron requests');
    return false;
  }
  return request.headers.get('authorization') === `Bearer ${secret}`;
}
