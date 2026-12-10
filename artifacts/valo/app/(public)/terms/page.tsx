import { Notice, PageHeader } from "@/components/page-parts";
import { launchedSite } from "@/lib/launch";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/terms");

export default function Terms() {
  const launched = launchedSite();
  const sections = launched
    ? [
        [
          "Not advice",
          "Valo does not provide legal, tax, accounting or regulatory advice. Documents you draft or customise are your own and are not reviewed by a lawyer or adviser.",
        ],
        [
          "Commercial terms",
          "Each paid template edition with an active offer displays its one-time price in naira, VAT treatment, edition access rule, licence text, and applicable refund policy before checkout.",
        ],
        [
          "Availability",
          "Valo maintains your saved workspace records and available downloads in line with the edition and retention terms shown in your workspace.",
        ],
        ["No endorsement", "No regulator or professional body has reviewed or endorsed Valo."],
      ]
    : [
        [
          "Not advice",
          "Valo does not provide legal, tax, accounting or regulatory advice. Drafts you write are your own and unreviewed.",
        ],
        [
          "Commercial terms",
          "A paid template edition with an offer shows its one-time price and licence on its page. These development notes do not set a refund policy or service level.",
        ],
        ["Availability", "The service may change or be reset during development without notice."],
        ["No endorsement", "No regulator or professional body has reviewed or endorsed Valo."],
      ];

  return (
    <div className="mx-auto max-w-3xl px-5 py-14 lg:px-8">
      <PageHeader eyebrow="Terms" title={launched ? "Terms of use" : "Terms of use, not yet approved"} />
      {!launched && (
        <Notice title="Development notice">
          These are working notes for a development build. They have not been approved by Valo&apos;s owners
          or legal advisers, and they are not final terms.
        </Notice>
      )}
      <div className="mt-10 grid gap-8">
        {sections.map(([h, b]: string[]) => (
          <section key={h}>
            <h2 className="font-display text-2xl">{h}</h2>
            <p className="mt-2 leading-relaxed text-muted-foreground">{b}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
