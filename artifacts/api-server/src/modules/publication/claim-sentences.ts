import type { GuideSentence, GuideSupport } from "./guidance-claim-map";
import type { TemplateSentence } from "./template-claim-map";

/**
 * How the claim maps' data files write their sentences: a guide's (guidance-claims-*.ts) and a
 * template's (template-claims-*.ts). Each builder only gives a sentence its kind; the map's builder
 * (guidance-claim-map.ts, template-claim-map.ts) checks every sentence against the text and its
 * passages. The module's index does not re-export these.
 */

/** A guide's sentence that says what an official text says. */
export const s = (text: string, ...support: GuideSupport[]): GuideSentence => ({
  kind: "source_statement",
  text,
  support,
});
/** A guide's sentence that is Valo's reading of an official text, or a caution drawn from it. */
export const reading = (text: string, ...support: GuideSupport[]): GuideSentence => ({
  kind: "interpretation",
  text,
  support,
});
/** A guide's practical suggestion, perhaps pointing to an official page. */
export const practice = (text: string, ...support: GuideSupport[]): GuideSentence =>
  support.length ? { kind: "optional_practice", text, support } : { kind: "optional_practice", text };
/** A guide's sentence that says what the guide itself does not cover or decide. */
export const limit = (text: string): GuideSentence => ({ kind: "guide_limit", text });
/** A guide's sentence that states nothing: it introduces a list or links two sentences. */
export const link = (text: string): GuideSentence => ({ kind: "not_a_claim", text });
/** A quotation a sentence rests on: the passage, its first and last words, and its place. */
export const q = (passage: string, from: string, to: string, locator: string): GuideSupport => ({
  passage,
  from,
  to,
  locator,
});

/** A template's sentence that is Valo's reading of an official text. */
export const templateReading = (text: string, ...support: GuideSupport[]): TemplateSentence => ({
  kind: "interpretation",
  text,
  support,
});
/** A term the parties to a template agree. */
export const templateTerm = (text: string): TemplateSentence => ({ kind: "party_term", text });
/** A template's practical suggestion, such as how to complete a blank. */
export const templatePractice = (text: string): TemplateSentence => ({ kind: "optional_practice", text });
/** A template's sentence that says what the template itself does not cover, decide or do. */
export const templateLimit = (text: string): TemplateSentence => ({ kind: "template_limit", text });
/** A template's sentence that states nothing: a title, a heading, a label, a blank or a signature line. */
export const templateNone = (text: string): TemplateSentence => ({ kind: "not_a_claim", text });
