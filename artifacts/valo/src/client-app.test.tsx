import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToString } from "react-dom/server";
import ClientApp from "./client-app";
import { screenDownload } from "./lib/screen-download";

test("a preload interrupted before mounting retries only once on demand, even with two readers", async () => {
  const component = { default: () => null };
  let calls = 0;
  const download = screenDownload(async () => {
    if (++calls === 1) throw Object.assign(new Error("interrupted"), { name: "ChunkLoadError" });
    return component;
  });
  download.preload();
  download.preload();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  const [first, second] = await Promise.all([download.open(), download.open()]);
  assert.equal(first, component);
  assert.equal(second, component);
  assert.equal(calls, 2);
});

test("a programming error still reaches the error boundary without a download retry", async () => {
  const bug = new TypeError("unexpected data");
  let calls = 0;
  const download = screenDownload(async () => {
    calls++;
    throw bug;
  });
  download.preload();
  await assert.rejects(download.open(), (error) => error === bug);
  assert.equal(calls, 1);
});

test("browser dynamic-import failures retry once and clear failed state so a later retry recovers", async () => {
  const component = { default: () => null };
  let calls = 0;
  const download = screenDownload(async () => {
    calls++;
    if (calls === 1) throw new TypeError("Failed to fetch dynamically imported module: /_next/chunk.js");
    if (calls === 2) throw new TypeError("Importing a module script failed.");
    return component;
  });
  const interrupted = await download.open();
  assert.notEqual(interrupted, component);
  assert.equal(calls, 2);
  const recovered = await download.open();
  assert.equal(recovered, component);
  assert.equal(calls, 3);
});

test("browser-only app server-renders a deterministic accessible loading shell", () => {
  const html = renderToString(React.createElement(ClientApp));
  assert.equal(
    html,
    '<div class="boot" aria-busy="true" aria-label="Loading Valo"><span class="boot-mark">V</span></div>',
  );
  assert.doesNotMatch(html, /BAILOUT_TO_CLIENT_SIDE_RENDERING|<template|window\.location/);
});

test("repeated server renders do not depend on browser state or chunk readiness", () => {
  const first = renderToString(React.createElement(ClientApp));
  const second = renderToString(React.createElement(ClientApp));
  assert.equal(second, first);
});
