import {
  useGetBuildStatus,
  getListOwnedTemplateEditionsQueryKey,
  useListOwnedTemplateEditions,
  type BuildStatus,
} from "@workspace/api-client-react";
import type { Identity } from "@/islands/identity-store";

export function useOwnedTemplateEditions(
  identity: Identity,
  hasPremium: boolean,
  initialStatus?: BuildStatus,
) {
  const session = identity.status === "signed-in" ? identity.sessionId : null;
  const ownership = useListOwnedTemplateEditions({
    query: {
      queryKey: [...getListOwnedTemplateEditionsQueryKey(), session],
      enabled: !!session && hasPremium,
      gcTime: 0,
      retry: false,
      // The labels change only after a purchase or a refund. Coming back to the tab rereads them; a
      // poll every 15 seconds also checked the sign-in live each time (decision 0003).
      refetchOnWindowFocus: true,
    },
  });
  const build = useGetBuildStatus({
    query: {
      enabled: hasPremium,
      staleTime: 60_000,
      retry: false,
      ...(initialStatus !== undefined ? { initialData: initialStatus } : {}),
    },
  });
  return {
    editions: new Set(session && hasPremium && ownership.isSuccess ? ownership.data : []),
    checking: !!session && hasPremium && ownership.isLoading,
    failed: !!session && hasPremium && ownership.isError,
    retry: () => void ownership.refetch(),
    statusFailed: hasPremium && build.isError,
    statusReady: build.isSuccess,
    retryStatus: () => void build.refetch(),
    checkout: !build.isSuccess
      ? ("closed" as const)
      : build.data?.livePaymentsEnabled
        ? ("live" as const)
        : build.data?.checkoutAvailable
          ? ("test" as const)
          : ("closed" as const),
  };
}
