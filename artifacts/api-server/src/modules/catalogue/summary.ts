/** The best complete opening sentences that fit on a catalogue card. A long single
 * sentence falls back to a marked excerpt ending at a word boundary. */
export function publicSummary(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  const limit = 260;
  if (clean.length < limit) return clean;
  const opening = clean.slice(0, limit);
  const sentences = opening.match(/^.*[.!?](?=\s|$)/u);
  if (sentences) return sentences[0];
  const words = opening.slice(0, limit - 1).replace(/\s+\S*$/u, "");
  return words + "…";
}
