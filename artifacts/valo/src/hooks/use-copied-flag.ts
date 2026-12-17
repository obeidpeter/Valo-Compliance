import { useCallback, useState } from "react";

/** How long a copy button says it copied, in milliseconds. */
const COPIED_FOR = 2500;

/**
 * Whether a copy button has just copied. Call `markCopied` once the clipboard has taken the text:
 * the flag is set and clears itself 2.5 seconds later, each copy with a timer of its own that is
 * left to run out if the component unmounts. `reset` clears it at once.
 */
export function useCopiedFlag(): [copied: boolean, markCopied: () => void, reset: () => void] {
  const [copied, setCopied] = useState(false);
  const markCopied = useCallback(() => {
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_FOR);
  }, []);
  const reset = useCallback(() => setCopied(false), []);
  return [copied, markCopied, reset];
}
