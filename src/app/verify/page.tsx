import { VerifyClient } from "@/components/VerifyClient";
import { getConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const sp = await searchParams;
  return <VerifyClient initialId={sp.id} demoMode={getConfig().demoMode} />;
}
