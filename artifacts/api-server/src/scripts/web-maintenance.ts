import { deadlinesSql, maintenanceTarget, reviewWindow, type Deadline } from "../lib/maintenance-report";
import { setting } from "../platform/settings";
import { initializeApplicationRuntime, runtimeEnvironment } from "../platform/valo-runtime-activation";
import { workerPaused } from "../platform/worker-topology";

// Operator only. No server route, scheduler, messaging or payment work.
try {
  const target = maintenanceTarget(process.argv.slice(2), setting("VALO_RELEASE_SHA"));
  if (!workerPaused()) throw Error("WEB_ONLY_REQUIRED");
  await initializeApplicationRuntime();
  const profile = runtimeEnvironment();
  const { pool } = await import("@workspace/db");
  try {
    const client = await pool.connect();
    let reviews: Deadline[];
    let backlog;
    try {
      await client.query("begin isolation level repeatable read read only");
      await client.query("set local statement_timeout='10s'");
      const marker = await client.query("select instance_id from valo_runtime_identity where singleton=true");
      if (marker.rows.length !== 1 || marker.rows[0].instance_id !== target.id)
        throw Error("DATABASE_MISMATCH");
      reviews = (await client.query<Deadline>(deadlinesSql)).rows;
      if (reviews.length > 1000) throw Error("INVENTORY_LIMIT");
      backlog = (
        await client.query(`select count(*)::int as overdue,min(retention_at) as oldest,
  (select count(*)::int from valo_export_objects where state='cleanup' and next_cleanup_at<=clock_timestamp()) as cleanup_due
  from valo_file_assets where retention_at<=clock_timestamp()`)
      ).rows[0];
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
    const { releasedResources, publishedTemplateCount } = await import("../modules/catalogue");
    const [articles, templates] = await Promise.all([releasedResources(), publishedTemplateCount()]);
    const visible = {
      articles: articles.length,
      templates,
      regulatory: articles.filter((article) => article.kind === "guidance").length,
    };
    const unexpectedCount = visible.articles < 82 || visible.templates < 40 || visible.regulatory < 30;
    const now = Date.now();
    const entries = reviews.map((row) => ({ ...row, window: reviewWindow(row, now) }));
    console.log(
      JSON.stringify({
        profile,
        release: target.sha,
        asOf: new Date(now),
        mode: target.apply ? "apply-expired-exports" : "report",
        visible,
        unexpectedCount,
        manualEditions: entries.length,
        regulatory: entries.filter((row) => row.kind === "regulatory_article").length,
        entries,
        backlog,
      }),
    );
    if (target.apply) {
      const { expireGeneratedExports, reconcileExportOrphans } = await import("../modules/exports");
      const expiration = await expireGeneratedExports();
      // Reconcile all document export objects marked for cleanup (including expired exports that were
      // later regenerated inline while workers are paused). Never run privacy erasure processing here.
      const jobs = await pool.query<{ id: string }>(
        `select o.job_id as id from valo_export_objects o
 where o.state='cleanup' and o.next_cleanup_at<=clock_timestamp()
 group by o.job_id order by min(o.next_cleanup_at),o.job_id limit 25`,
      );
      const cleanup = { cleaned: 0, failed: 0, privacyHeld: 0 };
      for (const job of jobs.rows) {
        const result = await reconcileExportOrphans(job.id);
        cleanup.cleaned += result.cleaned;
        cleanup.failed += result.failed;
        cleanup.privacyHeld += result.privacyHeld;
      }
      console.log(JSON.stringify({ expiration, cleanup }));
      if (expiration.failed || cleanup.failed || expiration.held || cleanup.privacyHeld) process.exitCode = 2;
    } else if (
      unexpectedCount ||
      entries.some((row) => row.window !== "current") ||
      backlog.overdue ||
      backlog.cleanup_due
    )
      process.exitCode = 2;
  } finally {
    await pool.end();
  }
} catch (error) {
  const code =
    error instanceof Error && /^[A-Z][A-Z0-9_]{2,80}$/.test(error.message)
      ? error.message
      : "WEB_MAINTENANCE_REFUSED_OR_INCOMPLETE";
  console.error(code);
  process.exitCode = 1;
}
