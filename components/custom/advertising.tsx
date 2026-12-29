import { AdSlot } from "@/components/custom/ad-slot";
import { campaignsFor, getAdvertising } from "@/lib/ads/server";
import type { AdPlacement } from "@/lib/ads/types";

export async function Advertising({
  placement,
  pageKey,
  className,
}: {
  placement: AdPlacement;
  pageKey: string;
  className?: string;
}) {
  const creatives = campaignsFor(await getAdvertising(), placement);
  if (!creatives.length) return null;
  return (
    <AdSlot
      key={`${pageKey}:${placement}`}
      placement={placement}
      pageKey={pageKey}
      creatives={creatives}
      className={className}
    />
  );
}
