const key = (uid: string) => `openHistoryEmail:${uid}`;

/** Ask the History page to open one email when it loads next. */
export const requestHistoryEmail = (uid: string, emailId: string): void =>
  sessionStorage.setItem(key(uid), emailId);

export function takeHistoryEmailRequest(uid: string): string | null {
  const emailId = sessionStorage.getItem(key(uid));
  sessionStorage.removeItem(key(uid));
  return emailId;
}
