# Valo Compliance — Platform Usability Standards

**Status:** Active engineering and design standard  
**Applies to:** All public pages (`artifacts/valo/app`, `artifacts/valo/src/public-screens`), private workspace screens (`artifacts/valo/src/screens`), shared UI components (`artifacts/valo/src/components`, `artifacts/valo/src/islands`), API error responses (`artifacts/api-server`), and generated documents (`lib/valo-core`).  
**Governing framework:** Jakob Nielsen's Five Principles of Usability — **Learnability, Efficiency, Memorability, Error Prevention & Recovery, and Satisfaction** — designed for Nigerian SMEs across affordable Android phones, unreliable cellular networks, WhatsApp-centric workflows, and professional advisers.

> **Core design test:** Every Valo screen must let a first-time or returning user answer five questions immediately without training:
> 1. **Where am I?**
> 2. **What can I do here?**
> 3. **What do I need to do next?**
> 4. **What have I already accomplished?**
> 5. **How do I get help if something goes wrong?**

---

## 1. Navigation Rules

1. **Five-section workspace cap:** The signed-in primary navigation (`WORKSPACE_SECTIONS` in `artifacts/valo/src/components/workspace-sections.ts`) must keep **5 concise top-level sections** (`Home`, `My documents`, `Requirements`, `Tasks`, `Business profile`) so all items fit comfortably on desktop and on a 320px–360px mobile bottom bar without horizontal scroll or awkward multi-line wrapping.
2. **Public navigation parity:** Public top navigation keeps **5 task-oriented sections** (`Templates`, `Check requirements`, `Guides & industries`, `Pricing`, `Help`). Never reintroduce overlapping top-level doors (`Library` vs `Resources` vs `Compliance`).
3. **One-tap mobile search / Quick Jump:** Both public and signed-in mobile headers expose a dedicated `>=44×44px` Search / Quick Jump button beside the menu toggle. Quick Jump (`Ctrl+K`) must always offer a `"Search templates & guides for “…“"` fallback when static routes return 0 matches.
4. **Mobile menu ergonomics:** Every mobile drawer must:
   - Expose `aria-expanded` and `aria-controls` pointing to the mounted drawer `id`.
   - Close cleanly on `Escape`, on tapping outside the drawer (`pointerdown`), and on link selection.
   - Return focus to the menu button when closed without navigation.
5. **No mid-wizard exit traps:** On focused multi-step flows (such as `/checker`), fixed mobile bottom bars must prioritize step progression (`Back` / `All steps` + `Next step`) rather than placing a competing bright primary exit button next to `Next step`.
6. **Breadcrumbs & orientation:** Every nested route (template detail, guide detail, industry detail, document editor, saved result detail, sub-views under Help/Workspace) renders visible breadcrumbs (`Home > Section > Current page`) and sets an accurate `<title>` via `pageTitle()`.
7. **Auth continuity:** Any route that requires sign-in (such as `/services`, `/workspace/purchases`, or guided task links) must pass a validated internal `returnTo` or `start` parameter, show a visible destination banner inside `AuthFrame` on **both desktop and mobile**, and persist the allowlisted intent in `sessionStorage` so mobile tab reloads during OTP verification never drop the user's goal.

---

## 2. Page Layout Conventions

1. **Above-the-fold clarity:** On a 360×780 phone, the page heading, 1-line purpose summary, and primary action or first form field must appear within the initial viewport. Never stack oversized headings (`>32px` on mobile), repeated disclaimers, or secondary metadata cards above the primary workflow.
2. **Workspace priority ordering:**
   - Actionable/urgent attention (`Needs your attention`) and continuation (`Continue where you left off`) precede setup checklists and secondary feature prompts.
   - In the Document Editor sidebar/stack, primary completion (`Still needed` → `Download this document`) precedes historical/secondary utilities (`Versions`, `Make another`).
3. **Consistent container rhythm:**
   - Public content pages use `mx-auto max-w-7xl px-5 py-6 sm:py-12 lg:px-8` (narrow reading pages: `max-w-4xl`).
   - Workspace pages use `mx-auto max-w-6xl px-5 py-6 sm:py-10 lg:px-8`.
4. **Progressive disclosure:** Secondary workflows (watermarked draft copies when a document is ready for a finished file, optional advanced tax/discount adjustments, empty payment-concern forms on past orders, full revision history past the 5 most recent versions, and technical error details) stay collapsed inside accessible `<details>` disclosures until needed.
5. **Zero-assumption prefill & reuse:** Never force users to re-type information already saved in their Business Profile, Letterhead, or Sales Book — surface 1-tap opt-in prefill chips or automatic profile prefill without silently mutating legally sensitive fields.

---

## 3. Typography and Spacing

1. **Typeface system:** Retain Valo's editorial identity — `Newsreader` (`.font-display`) for headings, `Instrument Sans` for UI/body, `JetBrains Mono` (`.font-mono`) for references, codes, and tabular figures — self-hosted with metric-matched fallbacks (`src/fonts.css`) and Nigerian diacritic support (`ẹ, ọ, ṣ`).
2. **Responsive heading scale:**
   - Primary `PageHeader` `h1`: `clamp(1.875rem, 4.5vw, 3.75rem)` (`30px` floor on 320px phones; `60px` max on wide desktops).
   - Document Editor editable title: `text-2xl sm:text-4xl` so at least 24+ characters remain readable on 320px–360px screens.
   - Strict heading hierarchy: exactly one `<h1>` per page; never skip levels (`h1` → `h2` → `h3`; never nest `h2` inside a sibling `h2` section).
3. **Minimum readable text:** Body copy `>=14px` (`0.875rem`), primary reading copy `16px` (`1rem`), tabular numerals (`tabular-nums`) for all Naira amounts and counts.
4. **Mandatory 16px mobile input rule:** Every `<input>`, `<select>`, and `<textarea>` must compute to at least `16px` (`1rem`) font-size on mobile viewports (`<1024px`) so iOS Safari never auto-zooms on focus. Never apply `text-xs` or `text-sm` to form inputs or selects on mobile.

---

## 4. Colour and Visual Hierarchy

1. **Valo palette:** Preserve Valo's warm paper (`--background`), crisp card (`--card`), deep forest green (`--primary`), warm ink (`--foreground`), ochre caution (`--ochre`), and crimson error (`--destructive`) tokens in both light and dark modes (`src/index.css`).
2. **Contrast floor (WCAG 2.2 AA):**
   - Normal text: `>= 4.5:1`; large text (`>=18pt` / `14pt` bold) & UI borders/icons: `>= 3:1`.
   - **Never lower container `opacity` (e.g. `opacity-80` / `opacity-70`) on cards containing `text-muted-foreground`**, as this drops contrast below 4.5:1. Use subtle surface toning (`bg-secondary/40`) instead.
3. **Semantic colour discipline — never colour alone:**
   - Every status pill must pair distinct colour tokens with unambiguous text and, where helpful, an icon:
     - Success / Ready / Confirmed: `.pill-forest`
     - Caution / Review / May apply: `.pill-ochre`
     - Failure / Overdue / Error: `.pill-destructive` (never reuse ochre warning pills for errors!)
     - Neutral / Informational / Draft: `.pill-ink`
   - Never style non-interactive table text in `text-primary` (reserved for interactive links and primary actions).
4. **Single surface radius system:** Use `.surface` (`var(--radius)`) consistently across cards and panels; avoid mixing `rounded-md`, `rounded-xl`, and `rounded-2xl` on sibling cards within the same view.

---

## 5. Button and Interaction Conventions

1. **One primary action per section:** Each screen or card highlights at most one `.btn-primary` (forest green) for the user's primary forward step; secondary actions use `.btn-secondary` or `.btn-ghost`; destructive confirmations use `.btn-destructive`.
2. **Explicit button types:** Every `<button>` must declare `type="button"` or `type="submit"` explicitly. Decorative icons inside buttons carry `aria-hidden="true"`.
3. **Touch target floor:**
   - **Hard WCAG 2.2 AA floor:** No visible interactive control may measure `< 24×24px` (excluding inline text links inside prose).
   - **Valo mobile standard:** Every button, tab, `<summary>` disclosure, checkbox/radio row, icon button, and standalone link on touch viewports must provide at least a `44×44px` (`min-h-11`) hit target (using transparent padding where the visual icon is smaller, such as task checkboxes).
4. **Action-oriented labels:** Use clear verb + object labels (`"Check my requirements"`, `"Make the finished PDF file"`, `"Confirm due date"`, `"Save business profile"`). Never use vague `"Submit"`, `"OK"`, or `"Click here"`.
5. **Immediate feedback & duplicate-click locks:** Every network mutation or file download disables duplicate triggers while in flight, shows a spinner and action verb (`"Saving…"`, `"Making PDF…"`, `"Downloading…"`), and exposes an inline `"Retry"` button on failure.
6. **Confirmation of destructive actions:** Any irreversible or high-effort destructive action (deleting/voiding records, clearing saved letterhead, cancelling a saved order, removing a prepared export, discarding a long unsent reply) requires `<ConfirmDialog destructive>` with clear consequences, `aria-describedby`, Escape cancel, and focus restoration on close.

---

## 6. Form Design

1. **Nigerian SME examples & plain hints:** Every unfamiliar or domain-specific field (legal form, manufacturing/repackaging, importing, turnover vs profit, LGA, payment basis, employment notice/leave terms) includes a concise plain-English hint or `"For example: …"` cue grounded in everyday Nigerian business contexts.
2. **Forgiving Naira & date input:**
   - Currency fields outside strict guided-money storage (`sales-forms.tsx`, `financial-fields.tsx`, `checker.tsx`) accept pasted `"₦1,250,000.50"` and `"NGN 1,250,000"` via `parsePastedNairaToKobo`; strict guided `MoneyInput` cleanly trims a pasted `"₦"`/`"NGN"` prefix on paste while preserving exact digits-only storage (`AI-003`).
   - Date inputs provide relevant quick chips (`Today` on issue dates; `Today`, `+7 days`, `+14 days`, `+30 days` on due dates — never misleading future chips on issue dates!).
3. **Timely, accessible validation:**
   - Do not show red errors on untouched fields before blur or submit.
   - Pair every error with `aria-invalid="true"`, `aria-describedby`, a visible destructive message explaining **how to fix it**, and automatic focus movement to the first invalid field on failed submit.
   - Always preserve every entered character after validation or server errors.
4. **Unsaved-work protection:** Every substantive editor or form (`DocumentEditor`, `ProfilePage`, `StationeryEditor`, `SalesForm`, `TicketFormInner`, `AccessSupportForm`, `PrivacyPage`, `AIDraftCompose`) registers with `useUnsavedNavigation` so accidental Back taps or route clicks warn before discarding unsaved edits.
5. **Focus management on dynamic additions:** Clicking `"+ Add item"`, `"+ Add line"`, or `"+ Add row"` moves focus directly into the new row's first input. Submitting a form into a confirmation state or opening an inline detail drawer moves focus to the confirmation/detail heading (`tabIndex={-1}`).
6. **URL state hygiene:** Use `history.replaceState` for debounced typing and tab/month switches so Android's Back button navigates cleanly to the previous page instead of replaying partial keystrokes.

---

## 7. Language and Terminology

1. **Plain Nigerian SME English:** Write so a secondary school student or market trader understands immediately, while remaining precise enough for an accountant or lawyer.
2. **Enforced forbidden-word list:** Never render any banned project/engineering word in `artifacts/api-server/src/test-support/old-words.ts` (`library`, `catalogue`, `shelf`, `business draft`, `draft document`, `rev`, `compliance guidance`, `source-governed`, `requirements checker`, `check rules`, `the checker`, `open a workspace`, `not released`, `assessment`, `whole kobo`, `operational aids`) or raw slugs (`retail-wholesale`) or raw camelCase keys (`hasPlaceOfBusinessInNigeria`, `Section3 exception`).
3. **One consistent term per concept across the entire app:**

| Always say | Never say |
| --- | --- |
| **Templates** (public) / **My documents** (workspace) | library, catalogue, shelf one, business draft |
| **Sales and contacts** | Sales Book (in customer UI) |
| **I do not know** | unknown |
| **Version 3** | rev 3, revision 3 |
| **Guides & industries** | compliance guidance, shelf two |
| **Check my requirements** | requirements checker, check rules |
| **Qualified adviser** / **Services** (on results) | professional advice / professional review |
| **18 Nov 2026** / **18 Nov 2026, 09:00** / **₦1,500.00** | raw ISO timestamps, browser-locale dates, whole kobo |

4. **Link unfamiliar terms to `/glossary`:** When regulatory terms (`CAC`, `Business Name`, `NAFDAC`, `NDPA`, `Turnover`, `Personal data`) first appear in Checker or Profile, offer a direct link to `/glossary`.
5. **Honesty & zero fake trust claims:** Never add fake testimonials, user counts, star ratings, or regulator endorsements (`discoverability.test.ts`). Keep customer-facing API error strings punctuated as complete sentences (`customer-sentences.test.ts`).

---

## 8. Error Handling, Offline & Network Resilience

1. **Bounded client timeouts:** Every `customFetch` / `fetchWithAuth` request enforces a bounded timeout (reads 25s, mutations 35s, file downloads 60s unless overridden) so stalled cellular sockets on Nigerian mobile networks never freeze disabled forms forever.
2. **Accurate error classification:** `describeError()` classifies `kind: "offline"` strictly for real offline/network failures and `kind: "timeout"` for aborted timeouts — never blaming a user's Wi-Fi for a JavaScript or JSON parse bug, and never blaming a download timeout on an expired session.
3. **Never render raw HTML or raw JS stacks to customers:** `download-file.ts` ignores HTML proxy error bodies (`502/503/504`), and `ErrorBoundary` displays calm recovery copy first with technical details hidden inside a collapsed `<details>` disclosure.
4. **Sticky, lie-fi-aware connectivity banner:** `<ConnectionNotice />` stays visible below the sticky masthead even when scrolled down long forms, reacts to both `navigator.onLine` and confirmed network fetch failures, and offers a one-tap `"Retry"` action when connection returns.
5. **Mobile save-failure visibility:** Sticky editor bars (`MobileEditorBar`) must surface `"Retry save"` on `error`, `"Resolve conflict"` on `conflict`, and `"Add title"` on `blocked` — never hiding failed saves off-screen.
6. **Duplicate-submission prevention:** Mutations use idempotency keys (`resolveIdempotencyKey`) or explicit uncertain-save warnings before retrying additive writes (`sales.tsx`) after an uncertain network drop.
7. **Copyable support references:** Every acknowledgement screen displaying a reference number (`AccessSupportForm`, `TicketFormInner`) includes a one-tap `"Copy reference"` button.

---

## 9. Mobile Responsiveness

1. **Mandatory 9-viewport matrix:** Every primary public and workspace route must render with **zero horizontal overflow** (`scrollWidth <= innerWidth`) across `320px`, `360px`, `390px`, `412px`, `768px`, `1024px`, `1366px`, `1440px`, and `1920px`.
2. **Third-party widget containment:** Embedded Clerk components (`<SignIn>`, `<SignUp>`, `<UserProfile>`) must be constrained to `max-width: 100%; min-width: 0` with zero horizontal scroll at 320px.
3. **Keyboard & sticky-bar clearance:** `focus-clear.ts` must keep focused inputs AND `<textarea>`s clear of sticky headers, bottom docks, and soft keyboards (capping bottom clearance when `visualViewport.height` shrinks on Android/iOS).
4. **Data-conscious networking:** Avoid unthrottled polling or uncached fetches on tab resume (`MobileDock` throttles visibility checks; export polling uses backoff and pauses while offline).
5. **WhatsApp-ready sharing:** Offer one-tap `"Share"` (`navigator.share`) or `"Copy link"` / `"Copy summary"` actions on public guides, templates, checker briefs, and ready documents.

---

## 10. Accessibility (WCAG 2.2 Level AA)

1. **Landmarks & skip links:** Every layout (including `AuthFrame`) provides a `"Skip to main content"` link targeting `#main-content`, a single `<main>`, named `<nav>` landmarks, and `<div role="note">` (not unnamed `<aside>`) for inline callouts (`Notice`).
2. **Keyboard operability:** Every flow is 100% operable via keyboard (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, Arrow keys in tabs/Quick Jump) with clear `:focus-visible` outlines (`>= 3:1` contrast) and zero focus traps.
3. **Toasts & live regions:**
   - Never destroy an active toast on `Tab` unless focus actually intersects the toast viewport (`toaster.tsx`).
   - Mount live-region containers persistently before populating announcements; never mount duplicate simultaneous `role="status"` announcements for the same event.
   - Use `role="alert"` + `text-destructive` for errors (`MfaVerification`, form errors) and `role="status"` for neutral/success updates.
4. **Reduced motion:** Honour `@media (prefers-reduced-motion: reduce)` globally across all CSS animations, transitions, and smooth scrolling.
5. **Honest verification:** Automated `axe-core` checks (WCAG 2.0/2.1/2.2 A & AA) are necessary but never sufficient; combine automated CI checks with manual keyboard, zoom (200%), and screen-reader testing.

---

## 11. Performance

1. **Laboratory targets (NFR-002 / Core Web Vitals):**
   - **LCP:** `<= 2.5s` on emulated Moto G4 / throttled 4G
   - **INP:** `<= 200ms`
   - **CLS:** `<= 0.1`
2. **Code splitting & SSR shells:** Public pages server-render complete HTML + masthead/footer shells with minimal hydrated islands; signed-in screens stay code-split via `lazyScreen` and preload only the active route chunk.
3. **No N+1 or redundant fan-out:** Batch DB queries (e.g., `bundleForOrder`, `publicBundleOffers`) and never fire per-row API fetches on page load.
4. **Transport compression:** Serve gzip-compressed API JSON/text payloads via `response-compression.ts` for bandwidth savings on Nigerian mobile networks.

---

## 12. Regulatory Communication Safeguards

1. **Never fabricate obligations or sources:** Every statutory obligation traces to an approved, date-stamped official source with verbatim quoted excerpt and locator.
2. **Distinguish certainty clearly:** Visually and verbally separate **Likely relevant**, **May apply**, **More information needed**, and **Not indicated** — with plain-English `"Why am I seeing this?"`, `"Next step"`, and inline source statute title before expansion.
3. **No misleading compliance scores:** Never render compliance percentages, readiness scores, or green checkmarks that imply legal compliance or regulator approval (`assessment-result.test.tsx`, `tasks.test.tsx`).
4. **Clear boundaries:** Preserve `"not legal, tax or accounting advice"`, `"no regulator endorses it"`, `"Recorded as done by you. Not regulator approval."`, and `"No professional providers are listed yet"` disclosures without repeating them obsessively on every card.
5. **Contextual adviser path:** When a checker result is uncertain, out of scope, or involves a regulated sector (e.g., NAFDAC), surface a calm link to `/services` (`"Ask a qualified adviser"` — never claiming endorsement or using prohibited phrasing).

---

## 13. Usability Acceptance Criteria

A feature or PR meets Valo's usability bar when:
- All critical user journeys complete cleanly with zero dead ends, zero preventable data-loss paths, and zero unexplained errors.
- `0` axe-core WCAG 2.0/2.1/2.2 A/AA violations across all affected desktop and mobile screens.
- `0` horizontal overflow across all 9 viewports (`320px`–`1920px`).
- `0` mobile interactive controls `< 24×24px` and all buttons/inputs/tabs/summaries/checkboxes `>= 44px` on coarse pointers.
- `0` mobile `<input>`/`<select>`/`<textarea>` elements with computed font-size `< 16px`.
- Full keyboard operability and visible focus rings verified manually and in CI (`NFR-006`).
- All wording, discoverability, formatting, and architecture checks pass (`pnpm test` + 8/8 CI).

---

## 14. Pre-Release Usability Checklist (For Developers & AI Coding Agents)

Before opening or merging any UI pull request:

- [ ] **5-question test:** Can a first-time Nigerian SME user answer *Where am I? What can I do? What's next? What's done? How do I get help?* within 5 seconds?
- [ ] **Plain language:** Zero forbidden words (`old-words.ts`), zero raw slugs/camelCase, Nigerian SME hints/examples on unfamiliar inputs, consistent cross-app terms.
- [ ] **Mobile 320px & 360px:** Zero horizontal scroll, `>=16px` input font sizes, `>=44px` touch targets, primary action/field visible without excessive scrolling, soft keyboard doesn't trap inputs.
- [ ] **Error & offline resilience:** Tested invalid inputs (errors actionable, focus moved, text preserved), tested offline/slow network (timeout doesn't lock UI, retry works, no duplicate creation, no raw HTML/JS stack shown).
- [ ] **Destructive safety:** Confirmations use `<ConfirmDialog destructive>` with `aria-describedby` and focus restore; unsaved forms use `useUnsavedNavigation`.
- [ ] **Accessibility:** Valid single-`h1` heading hierarchy, zero `opacity-*` contrast drops on muted text, persistent live regions, keyboard-only pass, `prefers-reduced-motion` respected, `0` axe-core AA violations.
- [ ] **Compliance honesty:** Zero fake compliance scores, zero fabricated sources, zero fake testimonials/counts, uncertain rules clearly separated from likely-relevant rules.
- [ ] **Automated & CI verification:** `typecheck`, `format:check`, `oxlint`, `valo:architecture`, `test:valo-web`, and full 8/8 GitHub Actions CI green.
