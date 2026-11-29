# Supported browsers (NFR-007)

NFR-007 asks for "Latest and preceding major Chrome, Edge, Firefox and Safari at release; Android
Chrome/iOS Safari; no horizontal page overflow at 360px", verified by "Document supported-version
matrix, real-device checks and touch interaction tests".

This page is the supported-version matrix. It says which browsers the site supports, what CI checks
on every change, what CI does not check, and what a person checks on real devices before a release.
No requirement is accepted by it, and none of the checks below has been made on a real device.

## What the site supports

| Browser | On | Versions |
| --- | --- | --- |
| Chrome | Windows, macOS and Linux computers | the latest major version at the release, and the one before it |
| Edge | Windows and macOS computers | the same |
| Firefox | Windows, macOS and Linux computers | the same |
| Safari | macOS computers | the same |
| Chrome on Android | Android phones | the same |
| Safari on iOS | iPhones | the same |

"At the release" means on the day the release is made: the version numbers are read then, from each
browser maker's own release notes, and written into the release's real-device record (below). Every
page must fit a screen 360 pixels wide without scrolling sideways.

## What CI checks on every change

The browser tests run in Playwright 1.65.0, the version the lockfile pins. Each Playwright version
pins one build of each of three browser engines (`browsers.json` in its `playwright-core` package):

| Engine | Build CI runs | The browsers it stands for |
| --- | --- | --- |
| Chromium | Chromium 158.0.8127.18 (Chrome for Testing) | Chrome and Edge, which are built on it |
| Firefox | Firefox 159.0 (Playwright's build) | Firefox |
| WebKit | WebKit 27.2 (Playwright's build) | Safari, which is built on it |

A test fails when this page stops naming the builds the locked Playwright pins
(`artifacts/api-server/src/scripts/other-browsers.test.ts`), so an upgrade of Playwright brings this
page up to date with it.

The web app's checks run in the `web-performance` job, on the compiled web server for the public
pages and on the app's own code with a stand-in identity for the signed-in screens:

| Supported browser | How CI shows it | What CI checks |
| --- | --- | --- |
| Chrome and Edge on a computer | Chromium at 1440 by 900 pixels | every browser test of the web app |
| Chrome on Android | Chromium as a Moto G4: 360 by 640 pixels, a touch screen, mobile layout and Android Chrome's browser name | every server-rendered public page, the requirements check and the signed-in workspace at 360 and 320 pixels wide without sideways scrolling; taps on the hero, the menu and the bottom bar; keyboard focus and the automated accessibility rules (NFR-006) |
| Firefox on a computer | Firefox at 1440 by 900 pixels, and as a window 360 by 640 pixels with a touch screen, since it has no phone mode | every server-rendered public page renders without a page error or a hydration mismatch, at 360 and 320 pixels wide without sideways scrolling, and at desktop width with the header's five links; taps open and close each page's menu and follow its links and the home page's two journeys; the library's search lists only what the words typed into it find, and a tap opens that card |
| Safari on a computer | WebKit at 1440 by 900 pixels | the same desktop checks as Firefox |
| Safari on iOS | WebKit with an iPhone's Safari settings (its browser name, screen density, mobile layout and touch screen) at 360 by 640 pixels | the same phone checks as Firefox |

## What CI does not check

- **The browsers themselves.** CI runs Playwright's builds of the three engines on Linux. Chrome and
  Edge add their own features to Chromium, Playwright's WebKit is not Safari, and nothing runs on
  macOS, Windows, iOS or Android.
- **The preceding major version.** One Playwright version pins one build of each engine, so CI runs
  one version of each.
- **Whether the pinned builds are the latest.** A Playwright build can be ahead of or behind a
  browser's stable release. The release's real-device record says how they compare.
- **Real devices.** Every phone in CI is emulated: its screen, density and touch, not its hardware,
  its on-screen keyboard or its browser's own bars.
- **Firefox and WebKit beyond the public pages.** The signed-in workspace, the requirements check's
  steps, sign-up and sign-in run in Chromium only; Firefox and WebKit open the sign-up and
  requirements check pages from the home page and check their titles.

## The real-device checks before a release

A person makes these checks before each release, with synthetic details only (test identities start
with `synthetic-`), in the sign-in provider's test instance, and records them with the release notes.

On each of these, at the latest major version at the release and, where the device allows it, the
one before it:

- an Android phone with Chrome;
- an iPhone with Safari;
- a computer with Chrome, one with Edge, one with Firefox, and a Mac with Safari.

Check on each:

1. The home page, the documents library, a template's page, the guidance pages and the help page do
   not scroll sideways. On a phone, check them upright and on its side.
2. The menu opens and closes with a tap, and each of its links opens its page.
3. "Create a document" and "Check my requirements" each open their page with one tap.
4. The library's search finds a template by its name, and a tap on its card opens it.
5. The requirements check takes each answer with taps and shows its result.
6. Signed in with a synthetic account: create a document from a free template, save it, and download
   it as Word and as PDF; both files open.
7. On a phone, the workspace's bottom bar shows its five sections and each opens with a tap.

Record, for each device: the device and its system version, the browser and its version, the date,
who checked, the result of each step, and each problem found. A problem found becomes a known issue
in `docs/valo/known-issues.json` before the release commit, as the release record copies that list
(OPS-005).
