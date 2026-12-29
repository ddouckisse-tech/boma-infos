import "server-only";
import { cache } from "react";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import type { AdCreative, AdPlacement } from "./types";

let reportedUnavailable = false;

/** One read per render; the existing editorial ISR refreshes it every five minutes. */
export const getAdvertising = cache(async (): Promise<AdCreative[]> => {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl || process.env.ADS_MODE === "off") return [];
  try {
    const campaigns: AdCreative[] = await new ConvexHttpClient(convexUrl).query(
      api.advertising.publicFeed,
      { manualOnly: true }
    );
    return campaigns.filter((c) => !c.demo);
  } catch {
    // An empty inventory or a missing backend never blocks reading the journal.
    // Do not print upstream errors: they can contain a configured endpoint/token.
    if (!reportedUnavailable) {
      console.warn(
        "Publicités indisponibles : emplacements masqués. Vérifiez la configuration de la régie interne."
      );
      reportedUnavailable = true;
    }
    return [];
  }
});

export const campaignsFor = (
  campaigns: AdCreative[],
  placement: AdPlacement
): AdCreative[] => {
  if (placement === "popup" || placement === "floating") return [];
  return campaigns
    .filter(
      (c) =>
        !c.demo &&
        c.placements.includes(placement) &&
        (placement === "article" || c.format === "banner")
    )
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 24);
};
