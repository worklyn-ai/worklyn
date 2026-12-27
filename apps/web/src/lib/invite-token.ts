/** The token from /invite/<token>. */
export function inviteTokenFromPath(pathname: string): string | null {
  const m = /^\/invite\/([A-Za-z0-9_-]{10,200})\/?$/.exec(pathname);
  return m ? m[1]! : null;
}
