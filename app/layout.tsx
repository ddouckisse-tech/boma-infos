import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { PreferencesScript } from "@/components/custom/preferences-script";
import { ServiceWorker } from "@/components/custom/service-worker";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { BRAND_LOGO } from "@/lib/brand";
import { EDITORIAL_ROBOTS, PUBLISHER_NAME, SITE, siteUrl } from "@/lib/site";
import { getAdSenseRuntimeConfig } from "@/lib/ads/adsense-config";
import "./globals.css";

// Une seule fonte variable, hébergée par le site pour les deux thèmes.
const jakarta = localFont({
  src: "./fonts/plus-jakarta-sans.woff2",
  variable: "--font-jakarta",
  weight: "200 800",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: SITE.title,
    template: `%s · ${SITE.name}`,
  },
  description: SITE.description,
  applicationName: SITE.name,
  authors: [{ name: PUBLISHER_NAME }],
  generator: undefined,
  formatDetection: { telephone: false },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png?v=boma-2",
  },
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION || undefined },
  alternates: {
    canonical: "/",
    types: {
      "application/rss+xml": [
        { url: "/rss.xml", title: `${SITE.name} — tous les articles` },
      ],
    },
  },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    locale: SITE.locale,
    title: SITE.title,
    description: SITE.description,
    url: "/",
    images: [
      {
        url: BRAND_LOGO.social,
        width: BRAND_LOGO.socialWidth,
        height: BRAND_LOGO.socialHeight,
        alt: SITE.name,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE.title,
    description: SITE.description,
    images: [BRAND_LOGO.social],
  },
  robots: EDITORIAL_ROBOTS,
  appleWebApp: {
    capable: true,
    title: SITE.name,
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Première peinture de la barre système. La préférence du lecteur prend le relais.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#2a4055" },
  ],
};

/**
 * Root layout — document shell only.
 *
 * The masthead and the footer moved to `app/(journal)/layout.tsx` at
 * milestone 3: the back office and the company portal are applications, not
 * pages of the newspaper, and they need their own chrome. What stays here is
 * what every route shares — the language, the two typefaces, the reader
 * preferences and the service worker — and **nothing that would grow the
 * shared JavaScript chunk**, since the public journal pays for it on every
 * page (CDC §5.4).
 */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  // A complete AdSense setup opts into per-request rendering for unique nonces.
  const nonce = getAdSenseRuntimeConfig()
    ? ((await headers()).get("x-nonce") ?? undefined)
    : undefined;
  return (
    <html
      lang="fr-GA"
      suppressHydrationWarning
      className={`${jakarta.variable} h-full`}
    >
      <head>
        <PreferencesScript nonce={nonce} />
      </head>
      <body className="flex min-h-full flex-col">
        {/* Ni Toaster ni TooltipProvider ici : `sonner` et le survol Radix
            pèsent une trentaine de kilo-octets de JavaScript sur *chaque*
            page pour des retours que le journal public rend en ligne, dans
            le contrôle lui-même. Le budget du §5.4 ne les finance pas. La
            galerie /design-system monte son propre TooltipProvider. */}
        <PreferencesProvider>{children}</PreferencesProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
