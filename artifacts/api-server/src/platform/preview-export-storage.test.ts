import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { previewWorker } from "./profile-capabilities";
import { previewExportDirectory, previewExportPath, openPreviewExport } from "./preview-export-storage";

test("workspace storage belongs only to a non-deployed development worker", () => {
  const env = { NODE_ENV: "development", VALO_WORKER_TOPOLOGY: "replit-workspace-preview" };
  assert.equal(previewWorker(env), true);
  assert.equal(previewWorker({ ...env, REPLIT_DEPLOYMENT_ID: "deployment" }), false);
  assert.equal(previewWorker({ ...env, NODE_ENV: "production" }), false);
  assert.equal(previewWorker({ ...env, VALO_WORKER_TOPOLOGY: "replit-autoscale-web" }), false);
});

test("preview objects are scoped, privately stored, size-limited and never overwritten", async (t) => {
  if (typeof process.getuid !== "function") {
    t.skip("the Replit workspace enforces POSIX file ownership and permissions");
    return;
  }
  const root = await mkdtemp(join(tmpdir(), "valo-preview-objects-"));
  const settings = {
    NODE_ENV: "development",
    VALO_WORKER_TOPOLOGY: "replit-workspace-preview",
    VALO_PREVIEW_EXPORT_DIRECTORY: root,
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  try {
    assert.equal(previewExportDirectory(), root);
    const key = `valo/development/${randomUUID()}/${randomUUID()}.docx`;
    await assert.rejects(previewExportPath(key.replace("development", "production")), /INVALID_PRIVATE_KEY/);
    const path = await previewExportPath(key);
    assert.ok(path);
    await writeFile(path, "preview", { flag: "wx", mode: 0o600 });
    await assert.rejects(writeFile(path, "replace", { flag: "wx" }), { code: "EEXIST" });
    const file = await openPreviewExport(path, 7);
    try {
      assert.equal(await readFile(file, "utf8"), "preview");
    } finally {
      await file.close();
    }
    await assert.rejects(openPreviewExport(path, 6), /INVALID_PREVIEW_EXPORT_FILE/);
    await chmod(root, 0o755);
    await assert.rejects(previewExportPath(key), /PRIVATE_PREVIEW_EXPORT_DIRECTORY_REQUIRED/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});
