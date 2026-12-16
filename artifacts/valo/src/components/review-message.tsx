import { useEffect, useState } from "react";

/** Nothing is dispatched. All details can be reviewed and edited before copying. */
export function ReviewMessage({ text, label = "Prepare a message" }: { text: string; label?: string }) {
  const [draft, setDraft] = useState(text);
  const [edited, setEdited] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!edited) setDraft(text);
  }, [edited, text]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft);
      setNotice("Copied. Paste it into WhatsApp or email when you’re ready.");
    } catch {
      setNotice("Select the text and copy it manually.");
    }
  }
  return (
    <details className="no-print mt-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary underline">{label}</summary>
      <label className="mt-1 block">
        <span className="label">Review before sharing</span>
        <textarea
          rows={4}
          className="field"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setEdited(true);
            setNotice("");
          }}
        />
      </label>
      <p className="mt-1 text-xs text-muted-foreground">
        Review names and amounts. No private workspace link is included. Nothing is sent automatically.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!draft.trim()}
          className="btn btn-ghost btn-sm"
          onClick={() => void copy()}
        >
          Copy for WhatsApp or email
        </button>
        {edited && draft !== text && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setDraft(text);
              setEdited(false);
              setNotice("Restored the suggested wording.");
            }}
          >
            Reset suggested message
          </button>
        )}
      </div>
      <p className={notice ? "mt-2" : "sr-only"} role="status">
        {notice}
      </p>
    </details>
  );
}
