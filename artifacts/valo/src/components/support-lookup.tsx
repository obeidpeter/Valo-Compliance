import { useId, useState } from "react";

export const isSupportReference = (text: string) =>
  /^VALO-(?:ACCESS-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);

/** Do not send free-form customer text or contact details in a query string. */
export function SupportLookup({
  reference,
  disabled,
  search,
}: {
  reference: string;
  disabled: boolean;
  search: (reference: string) => void;
}) {
  const [input, setInput] = useState(reference);
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        const value = input.trim();
        if (!isSupportReference(value)) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        search(value);
      }}
    >
      <div className="min-w-0 grow basis-64">
        <label htmlFor={id} className="label">
          Request reference
        </label>
        <input
          id={id}
          className="field w-full"
          value={input}
          placeholder="Paste the full VALO- reference"
          disabled={disabled}
          autoComplete="off"
          maxLength={60}
          aria-invalid={invalid}
          onChange={(e) => {
            setInput(e.target.value);
            setInvalid(false);
          }}
        />
      </div>
      <button type="submit" className="btn btn-secondary btn-sm" disabled={disabled}>
        Find request
      </button>
      {(input || reference) && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled}
          onClick={() => {
            setInput("");
            setInvalid(false);
            search("");
          }}
        >
          Clear reference
        </button>
      )}
      {invalid && (
        <p role="alert" className="w-full text-sm text-destructive">
          Enter the complete reference from your receipt, including VALO-.
        </p>
      )}
    </form>
  );
}
