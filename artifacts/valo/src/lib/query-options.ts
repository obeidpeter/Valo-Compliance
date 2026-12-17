/** Shared query options: short staleness, refresh when the tab regains focus. */
export const live = { staleTime: 30_000, refetchOnWindowFocus: true } as const;
