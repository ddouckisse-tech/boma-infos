import {
  NextResponse,
  type NextRequest,
  type NextFetchEvent,
} from "next/server";
import { getAdSenseRuntimeConfig } from "@/lib/ads/adsense-config";
import { articleLocale } from "@/lib/article-locale";
import { LOCALE_COOKIE } from "@/lib/preferences";
import { contentSecurityPolicy } from "@/lib/security-headers";

/**
 * Locale redirects, audience measurement and CSP nonces for rendered pages.
 *
 * An article view is counted **here**, as the request passes, and nowhere
 * else. No third-party tracker (the legacy site loads MonsterInsights and
 * Google Analytics), no cookie, no identifier, and — the point for §5.4 —
 * **no JavaScript and no extra request**: the count happens on a page that
 * is served from the ISR cache either way.
 *
 * The call is handed to `event.waitUntil` so the response is never delayed
 * by it, and a failure is swallowed: a counter is not worth a 500.
 */

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

/** `/article/<slug>` and nothing else — no query, no trailing segment. */
const ARTICLE = /^\/article\/([a-z0-9-]{1,501})$/;

function countView(pathname: string): Promise<unknown> | null {
  if (!convexUrl || process.env.AUDIENCE_DISABLED === "1") return null;
  const slug = ARTICLE.exec(pathname)?.[1];
  if (!slug) return null;
  return fetch(`${convexUrl}/api/mutation`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      path: "stats:recordView",
      args: { slug },
      format: "json",
    }),
  }).catch(() => undefined);
}

export function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;

  const language = articleLocale(pathname);
  // Keep two independent ISR and offline entries for each article.
  if (
    language === "fr" &&
    (request.method === "GET" || request.method === "HEAD") &&
    request.cookies.get(LOCALE_COOKIE)?.value === "en" &&
    !request.nextUrl.searchParams.has("original")
  ) {
    const english = request.nextUrl.clone();
    english.pathname = `/en${pathname}`;
    const response = NextResponse.redirect(english);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Vary", "Cookie");
    return response;
  }

  const counted = countView(language === "en" ? pathname.slice(3) : pathname);
  if (counted) event.waitUntil(counted);

  const advertising = getAdSenseRuntimeConfig();
  const requestHeaders = new Headers(request.headers);
  // Never trust a nonce or CSP supplied by the visitor.
  requestHeaders.delete("x-nonce");
  requestHeaders.delete("content-security-policy");
  const nonce = advertising
    ? Buffer.from(crypto.randomUUID()).toString("base64")
    : undefined;
  const policy = nonce ? contentSecurityPolicy(nonce) : undefined;
  if (nonce && policy) {
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("content-security-policy", policy);
  }
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (policy) response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|medias/|icons/|documents/|favicon.ico).*)",
  ],
};
