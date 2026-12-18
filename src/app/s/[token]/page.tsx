import { SigningExperience } from "@/components/SigningExperience";

export const dynamic = "force-dynamic";

export default async function SignPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <SigningExperience token={token} />;
}
