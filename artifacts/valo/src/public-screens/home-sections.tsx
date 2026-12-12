import type { ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
import type { BuildStatus, PublicCoverage, PublicItem } from "@workspace/api-client-react";
import { PublicLink as Link } from "@/components/public-link";
import { checkerExamples } from "@/lib/checker-examples";
import { formatCount, formatDay } from "@/lib/format";
import { industryName } from "@/lib/library-filters";
import { FeaturedTemplateCards, type FeaturedTemplate } from "@/islands/home-featured-templates";
import styles from "./home-sections.module.css";

export type HomeSections = Record<"industries" | "checker" | "featured" | "topics" | "pricing", ReactNode>;

const sectors = [
  ["packaged-food-manufacturing", "Snacks, drinks, spices and packaged foods."],
  ["restaurants-hospitality", "Restaurants, cafés, hotels and catering businesses."],
  ["retail-wholesale", "Shops, market stalls, distributors and wholesalers."],
  ["technology-software", "Software studios, app developers and technology services."],
  ["general-manufacturing", "Workshops, factories and makers of finished goods."],
  ["construction", "Contractors, builders and renovation businesses."],
  ["professional-services", "Consultants, advisers and service firms."],
  ["import-export", "Businesses moving goods across borders."],
] as const;

export function HomeIndustries({ coverage }: { coverage?: PublicCoverage | undefined }) {
  const selected = new Map(coverage?.industries.map((industry) => [industry.slug, industry]));
  return (
    <section className={styles.section} aria-labelledby="home-industries">
      <div className={styles.rail}>
        <div className={styles.headingRow}>
          <div>
            <p className="eyebrow">Industries</p>
            <h2 id="home-industries" className={styles.heading}>
              Find guidance for your industry.
            </h2>
            <p className={styles.lead}>
              Start with the guides and documents for the kind of business you run.
            </p>
          </div>
          <Link href="/industries" className={styles.textLink}>
            {coverage?.industries.length
              ? `All ${formatCount(coverage.industries.length)} industries`
              : "Browse industries"}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        {selected.size > 0 && (
          <ul className={styles.sectorGrid}>
            {sectors.map(([slug, description]) => {
              const industry = selected.get(slug);
              return (
                industry && (
                  <li key={slug}>
                    <Link href={"/industries/" + encodeURIComponent(industry.slug)} className={styles.sector}>
                      <h3>{industryName(industry.title)}</h3>
                      <p>{description}</p>
                      <span>
                        {formatCount(industry.publishedItems)} published{" "}
                        {industry.publishedItems === 1 ? "guide" : "guides"}
                      </span>
                    </Link>
                  </li>
                )
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export function HomeChecker({ rules }: { rules: string[] | null }) {
  if (!rules?.length)
    return (
      <section className={styles.checkerBand} aria-labelledby="home-checker">
        <div className={`${styles.rail} ${styles.split}`}>
          <div>
            <p className="eyebrow">Business guidance</p>
            <h2 id="home-checker" className={styles.heading}>
              Start with your industry.
            </h2>
            <p className={styles.lead}>
              Find examples and documents for your work. Check individual requirements with the authority.
            </p>
            <Link href="/industries" className={styles.lightButton}>
              Browse industries <ArrowRight aria-hidden="true" />
            </Link>
          </div>
          <ul className={styles.profiles}>
            {[
              ["/resources", "Read business guides"],
              ["/compliance#official-sources", "Find official sources"],
              ["/library?type=template", "Find a template"],
            ].map(([href, title]) => (
              <li key={href}>
                <Link href={href!} className={styles.profile}>
                  <h3>{title}</h3>
                  <ArrowRight aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  return (
    <section className={styles.checkerBand} aria-labelledby="home-checker">
      <div className={`${styles.rail} ${styles.split}`}>
        <div>
          <p className="eyebrow">Personalised guidance</p>
          <h2 id="home-checker" className={styles.heading}>
            Find out which requirements may apply.
          </h2>
          <p className={styles.lead}>
            Current checks include {rules.slice(0, 3).join(", ")}. Other topics may have guides only.
          </p>
          <Link href="/checker" className={styles.lightButton}>
            Start your check <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <div>
          <p className={styles.sampleIntro}>
            Explore a fictional business. Some examples may have no matching rule.
          </p>
          <ul className={styles.profiles}>
            {checkerExamples.map((profile) => (
              <li key={profile.id}>
                <Link href={"/checker?example=" + profile.id} className={styles.profile}>
                  <div>
                    <h3>{profile.title}</h3>
                    <p>{profile.summary}</p>
                  </div>
                  <ArrowRight aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function HomeFeatured({
  items,
  status,
}: {
  items: FeaturedTemplate[];
  status?: BuildStatus | undefined;
}) {
  return (
    <section className={styles.section} aria-labelledby="home-featured">
      <div className={styles.rail}>
        <div className={styles.headingRow}>
          <div>
            <p className="eyebrow">Featured templates</p>
            <h2 id="home-featured" className={styles.heading}>
              Start with these documents.
            </h2>
          </div>
          <Link href="/library?type=template" className={styles.textLink}>
            See all templates <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        {items.length ? (
          <FeaturedTemplateCards items={items} initialStatus={status} />
        ) : (
          <p className={styles.lead}>Browse templates to see the editions available now.</p>
        )}
      </div>
    </section>
  );
}

// Each topic opens an exact, currently released article. If the editor renames or withdraws it,
// leave the topic out until its destination is selected again.
const topics = [
  ["Registration and filings", "Prepare the annual return for a registered business name"],
  ["Tax", "Retrieve the correct Tax ID before creating another record"],
  ["Employment and payroll", "Put agreed employment particulars in a clear record"],
  ["Data protection", "What should I explain before collecting customer information?"],
  ["Consumer rights", "What price and transaction details should customers receive?"],
  ["Food and product registration", "Find the food-product route that matches your activity"],
] as const;

export function HomeTopics({ items }: { items: PublicItem[] }) {
  const guides = new Map(
    items
      .filter((item) => item.type === "guidance" && item.category === "Regulatory guidance")
      .map((item) => [item.title, item]),
  );
  const published = topics.flatMap(([topic, title]) => {
    const guide = guides.get(title);
    return guide ? [{ topic, guide }] : [];
  });
  return (
    <section className={styles.section} aria-labelledby="home-topics">
      <div className={`${styles.rail} ${styles.split}`}>
        <div>
          <p className="eyebrow">Compliance topics</p>
          <h2 id="home-topics" className={styles.heading}>
            Explore the rules behind the guidance.
          </h2>
          <p className={styles.lead}>Read the published guide and its official sources before you act.</p>
          <Link href="/compliance#official-sources" className={styles.textLink}>
            Find official sources <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        {published.length > 0 ? (
          <ul className={styles.topicGrid}>
            {published.map(({ topic, guide }) => (
              <li key={guide.id}>
                <Link href={"/resources/" + encodeURIComponent(guide.slug)} className={styles.topic}>
                  <h3>{topic}</h3>
                  <p>{guide.title}</p>
                  {guide.reviewedAt && <span>Sources checked {formatDay(guide.reviewedAt)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Link href="/compliance" className={styles.textLink}>
            Browse published guidance <ArrowRight aria-hidden="true" />
          </Link>
        )}
      </div>
    </section>
  );
}

export function HomePricing({
  freeTemplates,
  status,
}: {
  freeTemplates?: number | undefined;
  status?: BuildStatus | undefined;
}) {
  return (
    <section className={styles.pricingBand} aria-labelledby="home-pricing">
      <div className={`${styles.rail} ${styles.split}`}>
        <div>
          <p className="eyebrow">Pricing</p>
          <h2 id="home-pricing" className={styles.heading}>
            Read guidance for free. Pay for the templates you choose.
          </h2>
          <p className={styles.lead}>
            Premium templates show their one-time price and licence on the edition page. You can find your
            purchased editions in My Templates.
          </p>
        </div>
        <div className={styles.pricePanel}>
          <ul>
            <li>
              <Check aria-hidden="true" /> Read practical guides and regulatory articles for free
            </li>
            <li>
              <Check aria-hidden="true" />{" "}
              {freeTemplates === undefined
                ? "Browse free template editions"
                : `${formatCount(freeTemplates)} free template${freeTemplates === 1 ? "" : "s"} to download`}
            </li>
            <li>
              <Check aria-hidden="true" /> Download the original file for an edition you own
            </li>
          </ul>
          {status && !status.livePaymentsEnabled && (
            <p className={styles.checkoutNote}>
              {status.checkoutAvailable
                ? "Development checkout uses test payments."
                : "Checkout is currently closed. You can still see prices and licences."}
            </p>
          )}
          <Link href="/pricing" className="btn btn-primary">
            See template prices <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
