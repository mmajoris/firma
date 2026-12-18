import { notFound } from "next/navigation";
import { DemoSigningExperience } from "@/components/DemoSigningExperience";
import { getConfig } from "@/lib/config";
import { DEMO_DOCUMENT_TITLE, DEMO_SENDER_NAME } from "@/lib/demo";
import { ESIGN_CONSENT_VERSION, ESIGN_DISCLOSURE_TEXT } from "@/lib/types";

export const dynamic = "force-dynamic";

export default function DemoPage() {
  if (!getConfig().demoMode) {
    notFound();
  }

  return (
    <DemoSigningExperience
      documentTitle={DEMO_DOCUMENT_TITLE}
      senderName={DEMO_SENDER_NAME}
      esignVersion={ESIGN_CONSENT_VERSION}
      esignDisclosureText={ESIGN_DISCLOSURE_TEXT}
    />
  );
}
