/**
 * Previous, the page and Next, under a queue read a page at a time: a customer's support requests,
 * the staff support queue and the content referrals. Previous and Next move from `page`, the page
 * the screen asked for, while the words name `shown`, the page the server answered with. The queues
 * import it by its relative path: valo-support-ui.test.ts bundles support-cases.tsx and resolves the
 * web app's @/ paths only to .ts files.
 */
export function QueuePager({
  label,
  page,
  shown,
  hasMore,
  disabled,
  onPage,
}: {
  label: string;
  page: number;
  shown: number;
  hasMore: boolean;
  disabled: boolean;
  onPage: (page: number) => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3" role="group" aria-label={label}>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={page === 1 || disabled}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      <span className="text-sm">Page {shown}</span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={!hasMore || disabled}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
