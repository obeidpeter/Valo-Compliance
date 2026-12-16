export const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");

export const backgroundJobsPaused = () => process.env.NEXT_PUBLIC_VALO_WORKER_PAUSED === "true";
