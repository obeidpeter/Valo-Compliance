import type { ReactNode } from "react";
import { headers } from "next/headers";
import { faqStructuredData, StructuredData } from "@/components/structured-data";
import { helpFaqEntries } from "@/lib/help-faq";

export default async function HelpLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  return (
    <>
      <StructuredData data={faqStructuredData(helpFaqEntries())} {...(nonce ? { nonce } : {})} />
      {children}
    </>
  );
}
