import { useId, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CloudOff,
  List,
  Loader2,
  Pilcrow,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";
import type { DocumentBlock, DocumentBlockType } from "@workspace/api-client-react";
import { FINANCIAL_BLOCK_IDS } from "@/components/financial-fields";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict" | "blocked";

/** What each part of a document's own text is called. */
const BLOCK_NAMES: Record<DocumentBlockType, string> = {
  paragraph: "Paragraph",
  list: "List",
  table: "Table",
  heading: "Heading",
};

export function SaveIndicator({
  state,
  rev,
  onRetry,
}: {
  state: SaveState;
  rev: number;
  onRetry: () => void;
}) {
  const map: Record<SaveState, [string, string]> = {
    idle: ["", ""],
    dirty: ["Unsaved changes", "pill-ochre"],
    saving: ["Saving", "pill-ink"],
    saved: ["Saved · version " + rev, "pill-forest"],
    error: ["Not saved", "pill-ochre"],
    conflict: ["Not saved — changed somewhere else", "pill-ochre"],
    blocked: ["Needs a title to save", "pill-ochre"],
  };
  const [text, cls] = map[state];
  if (!text) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-live="polite">
      <span className={"pill " + cls} data-testid="status-save">
        {state === "saving" ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : state === "saved" ? (
          <Check className="h-3 w-3" />
        ) : state === "error" ? (
          <CloudOff className="h-3 w-3" />
        ) : (
          <span className="dot" />
        )}
        {text}
      </span>
      {state === "error" && (
        <>
          <span className="text-sm text-muted-foreground">Your edits are still on this page.</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRetry}
            data-testid="button-retry-save"
          >
            Retry saving
          </button>
        </>
      )}
    </div>
  );
}

/** A table with its first row marked as its heading row, which the files repeat at the top of each
 * page, or with the mark taken off (docs/architecture/editor.md). */
export function withHeadingRow(block: DocumentBlock, heading: boolean): DocumentBlock {
  const { headerRows: _headerRows, ...rest } = block;
  return heading ? { ...rest, headerRows: 1 } : rest;
}

export function BlockEditor({
  block,
  index,
  count,
  onChange,
  onMove,
  onDelete,
}: {
  block: DocumentBlock;
  index: number;
  count: number;
  onChange: (b: DocumentBlock) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const [confirmTrim, setConfirmTrim] = useState<"row" | "column" | null>(null);
  const captionId = useId();
  const Icon = block.type === "list" ? List : block.type === "table" ? Table2 : Pilcrow;
  const locked = FINANCIAL_BLOCK_IDS.includes(block.id);
  const lastRowHasText =
    block.type === "table" &&
    block.rows.length > 1 &&
    (block.rows[block.rows.length - 1]?.some((c) => c.trim().length > 0) ?? false);
  const lastColHasText =
    block.type === "table" &&
    (block.rows[0]?.length ?? 0) > 1 &&
    block.rows.some((r) => (r[r.length - 1]?.trim().length ?? 0) > 0);
  if (locked) {
    return (
      <li className="rounded-xl border border-dashed border-border p-3" data-testid={"block-" + index}>
        <p id={captionId} className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Table2 className="h-3.5 w-3.5" />
          {block.text || "Financial table"} · change it in Financial details above
        </p>
        {/* A table wider than a phone scrolls within its box, so the keyboard can reach it to scroll. */}
        <div
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          role="region"
          aria-labelledby={captionId}
          tabIndex={0}
        >
          <table className="w-full border-collapse text-sm">
            <tbody>
              {block.rows.map((r, i) => (
                <tr key={i} className={i === 0 ? "font-medium" : ""}>
                  {r.map((c, j) => (
                    <td key={j} className="border border-border px-2.5 py-1.5 tabular-nums">
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </li>
    );
  }
  return (
    <li
      className="group relative rounded-xl border border-transparent p-1 transition-colors focus-within:border-border hover:border-border"
      data-testid={"block-" + index}
    >
      <div className="mb-1 flex items-center justify-between px-2 pt-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {BLOCK_NAMES[block.type]}
        </span>
        <span className="flex gap-1 opacity-80 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 sm:opacity-65">
          <IconBtn label="Move up" disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </IconBtn>
          <IconBtn label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </IconBtn>
          <IconBtn
            label={"Delete this " + BLOCK_NAMES[block.type].toLowerCase()}
            disabled={count === 1}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconBtn>
        </span>
      </div>
      {block.type === "table" ? (
        <div className="overflow-x-auto px-1 pb-1">
          <table className="w-full border-collapse text-sm">
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={ri} className={ri === 0 && block.headerRows === 1 ? "font-medium" : undefined}>
                  {row.map((cell, ci) => (
                    <td key={ci} className="min-w-[8rem] border border-border p-0">
                      <input
                        aria-label={"Row " + (ri + 1) + " column " + (ci + 1)}
                        className="w-full min-w-[8rem] bg-transparent px-2.5 py-2 outline-none focus:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        maxLength={1000}
                        value={cell}
                        onChange={(e) =>
                          onChange({
                            ...block,
                            rows: block.rows.map((r, x) =>
                              x === ri ? r.map((c, y) => (y === ci ? e.target.value : c)) : r,
                            ),
                          })
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm !px-3 text-xs"
              disabled={block.rows.length >= 100}
              onClick={() => {
                setConfirmTrim(null);
                const nextRow = block.rows.length;
                onChange({ ...block, rows: [...block.rows, block.rows[0]?.map(() => "") ?? [""]] });
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLInputElement>(
                      `[data-testid="block-${index}"] input[aria-label="Row ${nextRow + 1} column 1"]`,
                    )
                    ?.focus(),
                );
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a row
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm !px-3 text-xs"
              disabled={block.rows.length <= 1}
              onClick={() => {
                if (lastRowHasText && confirmTrim !== "row") {
                  setConfirmTrim("row");
                  return;
                }
                setConfirmTrim(null);
                onChange({ ...block, rows: block.rows.slice(0, -1) });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {confirmTrim === "row" ? "Confirm remove last row" : "Remove row"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm !px-3 text-xs"
              disabled={(block.rows[0]?.length ?? 0) >= 10}
              onClick={() => {
                setConfirmTrim(null);
                onChange({ ...block, rows: block.rows.map((r) => [...r, ""]) });
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add a column
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm !px-3 text-xs"
              disabled={(block.rows[0]?.length ?? 0) <= 1}
              onClick={() => {
                if (lastColHasText && confirmTrim !== "column") {
                  setConfirmTrim("column");
                  return;
                }
                setConfirmTrim(null);
                onChange({ ...block, rows: block.rows.map((r) => r.slice(0, -1)) });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {confirmTrim === "column" ? "Confirm remove last column" : "Remove column"}
            </button>
            {confirmTrim && (
              <button
                type="button"
                className="btn btn-ghost btn-sm !px-3 text-xs"
                onClick={() => setConfirmTrim(null)}
              >
                Cancel
              </button>
            )}
          </div>
          <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={block.headerRows === 1}
              onChange={(e) => onChange(withHeadingRow(block, e.target.checked))}
              data-testid={"checkbox-heading-row-" + index}
            />
            First row is a heading
          </label>
        </div>
      ) : (
        <textarea
          aria-label={block.type === "list" ? "List items, one per line" : "Paragraph"}
          className="min-h-24 w-full resize-y rounded-lg bg-transparent px-2.5 py-2 leading-relaxed outline-none focus:bg-background focus-visible:ring-2 focus-visible:ring-ring"
          maxLength={8000}
          value={block.text}
          placeholder={block.type === "list" ? "One item per line" : "Write in your own words"}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
          data-testid={"input-block-" + index}
        />
      )}
    </li>
  );
}

function IconBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-30 sm:min-h-9 sm:min-w-9"
    >
      {children}
    </button>
  );
}
