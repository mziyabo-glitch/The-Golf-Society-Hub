export function membershipGuardRedirecting(redirecting: boolean, isMember: boolean): boolean {
  return redirecting && !isMember;
}
