import { AccessGuard } from "@/components/custom/access-guard";
import { FlashManager } from "@/components/custom/flash-manager";

export default function FlashInfoPage() {
  return (
    <AccessGuard permission="settings:manage">
      <FlashManager />
    </AccessGuard>
  );
}
