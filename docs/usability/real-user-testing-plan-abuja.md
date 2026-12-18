# Valo Compliance — Abuja Real-User Usability Testing Plan

**Purpose:** Validate Valo's Learnability, Efficiency, Memorability, Error Recovery, and Satisfaction with real Nigerian small business owners and professional advisers in Abuja before public launch.  
**Data safeguard:** All sessions run strictly in the **development / staging sandbox** using **made-up / synthetic business details only**. Never enter real customer records, real TIN/BVN/NIN numbers, live payment cards, or confidential contracts (`AGENTS.md` §1 & §8).

---

## 1. Study Design & Participant Selection (Abuja Field Cohort)

Recruit **8 participants** across Abuja (6 core SMEs + 2 professional/returning controls) to reflect Valo's six target personas. Conduct sessions in person at participants' shops/offices (e.g., Gudu Market, Wuse II, Utako, Gwarinpa, Central Area) on **participants' own Android smartphones on regular mobile data** (plus 2 desktop sessions for professional advisers) so testing captures real-world screen sizes, sunlight glare, network latency, and WhatsApp habits.

| Slot | Target Persona | Representative Abuja Business Type | Primary Device & Network | Digital Comfort |
| --- | --- | --- | --- | --- |
| **P1** | Persona A — Market Trader | Provisions, fabrics, or building-materials trader (Gudu Market / Wuse Market) | Budget Android (`360px` wide), 3G/4G MTN or Airtel | WhatsApp-first; little/no formal business software |
| **P2** | Persona A — Micro-Retailer | Phone accessories or tailoring shop (Utako / Nyanya) | Budget Android (`360–390px`), mobile data | WhatsApp & banking apps only |
| **P3** | Persona B — First-Time Entrepreneur | Newly starting catering, logistics, or social-media retail vendor (Gwarinpa) | Mid-range Android / iPhone (`390px`) | Comfortable with apps; unfamiliar with CAC/FIRS/NDPA |
| **P4** | Persona B — Side-Hustle Founder | Freelance designer / events planner registering first business (Wuse II) | Smartphone + laptop | Digitally fluent; confused by regulatory rules |
| **P5** | Persona C — Growing SME Owner | 5–12 staff pharmacy retail, printing press, or mini-mart (Wuse II / Garki) | Android + Windows laptop | Uses spreadsheets/invoicing occasionally; needs HR contracts & tracking |
| **P6** | Persona D — Regulated Producer | Small packaged food (spices, chin-chin, zobo) or natural cosmetics/skincare maker (Lugbe / Kubwa) | Android (`360–412px`) | Needs clarity on NAFDAC vs CAC vs state permits |
| **P7** | Persona E — Returning User Control | Any P1–P6 participant invited back **14–28 days later** for memorability retest (recruit 4 of P1–P6 to return) | Same personal device | Tests recall & resumption after absence |
| **P8** | Persona F — Professional Adviser | Chartered accountant, SME lawyer, or CAC-accredited business consultant (Central Area / Maitama) | Desktop (`1366–1440px`) + phone | High expectations for speed, statutory accuracy & source citations |

**Incentive & Ethics:** Provide a modest, transparent thank-you stipend or airtime/data voucher (approved separately by the product owner; zero payment obligations assumed here) regardless of whether they finish every task. Obtain signed/verbal consent to record screen audio/video for internal product improvement only.

---

## 2. Session Logistics & Moderator Script

- **Duration:** 45–60 minutes per participant (Session 1); 20–25 minutes (Session 2 Memorability Retest, 2–4 weeks later).
- **Setup:** Pre-create a synthetic test persona sheet (e.g., *"Kano Spice Ventures, registered Business Name, 3 staff, Gudu Market Abuja, annual sales under ₦25 million"*) so participants never type real personal or financial data. Prepare a sandbox test email inbox on a secondary phone or pre-verified test account if email OTP takes >2 minutes.
- **Think-Aloud Instructions (Read Verbatim):**
  > *"Thank you for helping us test Valo. Today we are testing the website — **not you**. There are no right or wrong answers, and you cannot break anything. Please use the made-up business details on this card, not your real business details. As you look at each screen, please say out loud what you think it means, what you expect to happen before you tap, and anything that feels confusing, slow, or surprising. I will stay quiet while you try each task so we can see where the site needs to be clearer. If you get completely stuck, just tell me and we will move on."*
- **Golden Moderator Rules:**
  - Never point to a button, explain a term, or rescue a participant before they explicitly give up or spend >3 minutes looping.
  - When they ask *"Should I tap this?"*, reply neutrally: *"What would you try if I weren't here?"*
  - Record exact verbatim quotes whenever they hesitate, frown, or misread a label.

---

## 3. Core Test Scenarios (8 Tasks Mapping to the 20 Journeys)

| Task | Scenario Prompt Given to Participant | Target Journeys | Success Criteria (Unassisted) |
| --- | --- | --- | --- |
| **T1 — 5-Second First Impression** | Open the Valo homepage (do not tap yet for 10 seconds). *"In your own words, what does this website do, and where would you tap first?"* | Journey 1 | Accurately describes both business documents and business rules/requirements; identifies one primary CTA. |
| **T2 — Check Business Requirements** | *"Using the made-up business card (e.g., packaged spice business in Abuja with 3 staff), find out which government rules may apply to you, why one of them applies, and inspect the official legal source."* | Journeys 3, 4, 5, 6 | Completes checker without fatal misclassification; opens `"Why am I seeing this?"` and expands official source citation; accurately distinguishes *"Likely relevant"* from *"May apply"* (does NOT think they are now "legally compliant"). |
| **T3 — Sign Up, Save & Profile Update** | *"Create a test account (or sign in to your test account), save your check result, then imagine your business grew from 3 staff to 12 staff — update your details and recheck what changed."* | Journeys 2, 7 | Completes auth handoff without losing context; saves result; updates profile and runs recheck without re-typing unrelated answers; identifies diff. |
| **T4 — Find & Preview Employment Contract** | *"You are hiring a full-time shop assistant. Search for an employment contract template and check what it includes before starting."* | Journeys 8, 9 | Finds template via Search/Templates, inspects preview & price/format clearly. |
| **T5 — Create, Customise & Save Draft Invoice** | *"Create an invoice for Gudu Supermarket Ltd for 4 bags of rice at ₦85,000 each (try pasting `₦85,000`). Save your work halfway through and return to Home."* | Journeys 9, 10, 18 | Enters/pastes Naira amount cleanly, sees `"Saved"`, navigates away safely without data loss. |
| **T6 — Resume, Recover From Error & Download** | *"Reopen your invoice, intentionally enter an invalid amount (like `abc`) to see what happens, fix it, simulate turning airplane mode ON then OFF, and generate/download a PDF file."* | Journeys 11, 12, 16, 17 | Recovers from validation error without losing other fields; understands offline banner and retries cleanly; downloads PDF or Word file. |
| **T7 — Compliance Tasks & Deadlines** | *"Turn one applicable requirement from your check into a to-do task, confirm a due date next month, and see how you would get a calendar reminder."* | Journey 14 | Creates task, confirms due date, locates Reminders / `.ics` calendar export, understands marking done is personal tracking only (not regulator approval). |
| **T8 — Get Specialist Help / Keyboard Check** | *"Suppose you aren't sure whether NAFDAC applies to your repackaged spices and want to ask a specialist for help — show how you would do that."* *(P8 Desktop also performs T2/T4 using keyboard only.)* | Journeys 15, 19 | Locates `/services` or WhatsApp brief copy without hunting through the footer; understands Valo does not list providers or promise fees yet. |

---

## 4. Memorability Retest Protocol (Session 2 — 14 to 28 Days Later)

Invite **4 participants from Session 1 (P1, P3, P5, P6)** back 2–4 weeks later with **zero refresher or coaching**:
1. **M1 — Retrieval:** *"Find the invoice you started last time for Gudu Supermarket Ltd and download its PDF."* (Target: `<= 45s`, `<= 3 taps`, unassisted.)
2. **M2 — Status & Obligations:** *"Check what compliance tasks you still have open and whether any due date is coming up soon."* (Target: `<= 30s`, locates Tasks/Attention banner cleanly.)
3. **M3 — Resume & Recheck:** *"Check when your business requirements were last checked and start a quick recheck."* (Target: `<= 45s`, no confusion about where to click.)

---

## 5. Observation Sheet Template (Copy One Per Participant)

```text
Participant ID: P__   Date: __________   Location: ______________
Device & Width: ___________________   Network (3G/4G/Wi-Fi): _______
Moderator: ________________________   Session: [ ] Initial  [ ] Retest (Day +__)

| Task | Outcome (Pass / Pass w/ Struggle / Fail) | Time (s) | Taps / Clicks | Errors / Wrong Turns | Confusion / Verbatim Quote |
|------|------------------------------------------|----------|---------------|----------------------|----------------------------|
| T1   |                                          |          |               |                      |                            |
| T2   |                                          |          |               |                      |                            |
| T3   |                                          |          |               |                      |                            |
| T4   |                                          |          |               |                      |                            |
| T5   |                                          |          |               |                      |                            |
| T6   |                                          |          |               |                      |                            |
| T7   |                                          |          |               |                      |                            |
| T8   |                                          |          |               |                      |                            |

Regulatory Comprehension Check (Ask after T2 & T7):
- "Does finishing this check mean your business is legally compliant?"  [ ] Correctly said No  [ ] Misunderstood
- "Does ticking a task 'Done' notify CAC or NAFDAC?"                   [ ] Correctly said No  [ ] Misunderstood
- "Which words on screen felt confusing or too technical?" ___________________________________________________
```

---

## 6. Post-Session Satisfaction Questionnaire (Standard SUS + 3 Valo Trust Items)

Administer the standard **10-item System Usability Scale (SUS)** (1 = Strongly Disagree to 5 = Strongly Agree):
1. I think that I would like to use Valo frequently.
2. I found Valo unnecessarily complex.
3. I thought Valo was easy to use.
4. I think that I would need the support of a technical person to be able to use Valo.
5. I found the various functions in Valo were well integrated.
6. I thought there was too much inconsistency in Valo.
7. I would imagine that most business owners would learn to use Valo very quickly.
8. I found Valo very cumbersome to use.
9. I felt very confident using Valo.
10. I needed to learn a lot of things before I could get going with Valo.

*(Scoring: odd items `score - 1`, even items `5 - score`, sum × 2.5 = 0–100 SUS score.)*

**Additional Valo Confidence & Clarity Questions (1–5 scale + open comment):**
- *"Did Valo make business rules feel calmer and more manageable than before?"*
- *"Would you feel comfortable sharing a Valo invoice or requirements summary on WhatsApp?"*
- *"What single change would make Valo most helpful for your day-to-day business?"*

---

## 7. Recommended Launch Acceptance Thresholds

| Metric | Target Threshold | Action if Missed |
| --- | --- | --- |
| **Unassisted task completion (T1–T8)** | `>= 90%` overall; `100%` on T1, T5, T6 | Any task `< 80%` triggers a P0/P1 redesign pass before launch |
| **Regulatory comprehension check** | `100%` correctly recognize non-advice & personal tracking boundaries | Immediately tighten result/task disclosure visibility |
| **Preventable data-loss incidents** | `0` across all sessions (including T6 offline test) | Treat as P0 blocker |
| **Mean SUS Score** | `>= 85 / 100` (minimum individual score `>= 70`) | Inspect any sub-70 session verbatim notes for systemic friction |
| **Memorability retest (M1–M3, Day 14–28)** | `>= 90%` unassisted completion within time targets | Simplify workspace home & retrieval cues |
| **5-second comprehension (T1)** | `>= 7 / 8` accurately explain Valo's dual purpose | Refine homepage above-the-fold copy |
