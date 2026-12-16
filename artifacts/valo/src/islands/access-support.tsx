"use client";

import type { AccessSupportInputTopic } from "@workspace/api-client-react";
import { AccessSupportForm } from "@/components/access-support-form";

/** The access support form on a server-rendered page (uses PublicProviders' QueryClient). */
export function AccessSupportIsland({
  defaultTopic,
  entryPath = "",
}: {
  defaultTopic: AccessSupportInputTopic;
  entryPath?: string;
}) {
  return <AccessSupportForm defaultTopic={defaultTopic} entryPath={entryPath} />;
}
