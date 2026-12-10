export type ServiceAuthIntent = "claim" | "report" | "delete";

export function buildIntentLoginHref(currentUrl: URL, loginPath: string, intent: ServiceAuthIntent): string {
  const returnTo = new URL(currentUrl.href);
  returnTo.searchParams.set("intent", intent);

  const loginUrl = new URL(loginPath, currentUrl.origin);
  loginUrl.searchParams.set("returnTo", `${returnTo.pathname}${returnTo.search}${returnTo.hash}`);
  return loginUrl.toString();
}

export function buildClaimLoginHref(currentUrl: URL, loginPath: string): string {
  return buildIntentLoginHref(currentUrl, loginPath, "claim");
}

export function preserveAuthReturnTo(targetUrl: string, currentUrl: URL): string {
  const returnTo = currentUrl.searchParams.get("returnTo");
  if (!returnTo || !returnTo.startsWith("/") || returnTo.startsWith("//")) return targetUrl;

  const target = new URL(targetUrl, currentUrl.origin);
  if (target.origin !== currentUrl.origin) return targetUrl;
  target.searchParams.set("returnTo", returnTo);
  return `${target.pathname}${target.search}${target.hash}`;
}
