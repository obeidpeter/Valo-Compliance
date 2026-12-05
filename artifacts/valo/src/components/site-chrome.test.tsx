import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DevBanner } from "./site-chrome";

test("the banner names the copy of Valo its build is for: staging asks for a test account, development keeps its notes", () => {
  const staging = renderToStaticMarkup(<DevBanner profile="staging" />);
  assert.match(staging, />Staging</);
  assert.match(staging, /A test copy of Valo\. Sign in with a test account, and use made-up details only\./);
  assert.doesNotMatch(staging, /Development build|Developer notes/);
  // A build that names no profile, as development's does, keeps the development banner.
  for (const profile of [undefined, "", "development", "production"]) {
    const banner = renderToStaticMarkup(
      profile === undefined ? <DevBanner /> : <DevBanner profile={profile} />,
    );
    assert.match(banner, />Development build</, String(profile));
    assert.match(banner, /data-testid="link-dev-notes"/, String(profile));
    assert.doesNotMatch(banner, /Staging|test account/, String(profile));
  }
});

test("a web build carries the profile it is built for to its pages, and none when it names none", () => {
  const config = new URL("../../next.config.mjs", import.meta.url).href;
  // A process of its own reads the build's configuration as the build does, with only the given settings.
  const built = (env: Record<string, string>) => {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { default: c } = await import(${JSON.stringify(config)}); ` +
          "console.log(JSON.stringify(c.env.NEXT_PUBLIC_VALO_ENVIRONMENT));",
      ],
      {
        env: { NODE_ENV: "production", PATH: process.env.PATH ?? "", ...env },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout) as string;
  };
  assert.equal(built({ VALO_ENVIRONMENT: "staging" }), "staging");
  assert.equal(built({}), "");
});
