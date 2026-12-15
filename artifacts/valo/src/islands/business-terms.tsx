"use client";

import { useState } from "react";
import { PublicLink } from "@/components/public-link";
import { matchesClientSearch } from "@/lib/client-search";
import { formatCount } from "@/lib/format";

// Short reading aids only. Keep applicability, dates, rates and filing instructions on their checked pages.
const terms: readonly [string, string, string, string][] = [
  [
    "Annual return",
    "An update about a registered business. When you see “return”, check which agency is asking and which year it covers.",
    "Explore registration",
    "/business-registration-nigeria",
  ],
  [
    "Balance due",
    "The amount still unpaid. If the invoice is for ₦50,000 and the customer has paid ₦20,000, the balance is ₦30,000.",
    "See an invoice",
    "/free-invoice-template-nigeria",
  ],
  [
    "Business name",
    "The name under which a person or team trades. Check the spelling against the name on your own registration documents.",
    "Explore business names",
    "/business-registration-nigeria",
  ],
  [
    "CAC",
    "Corporate Affairs Commission. You may see CAC on registration documents and records of changes to a business.",
    "Explore registration",
    "/business-registration-nigeria",
  ],
  [
    "Delivery note",
    "A record of what was delivered and received. It can help a customer check quantities before paying.",
    "Find a delivery note",
    "/library?type=template&q=delivery",
  ],
  [
    "Deposit",
    "A first payment towards an agreed total. Keep the date, reference and amount with the relevant invoice.",
    "See a worked example",
    "/free-invoice-template-nigeria",
  ],
  [
    "Employment contract",
    "A record of the terms an employer and employee agree to. An offer letter usually comes earlier in the conversation.",
    "Compare hiring documents",
    "/employment-contract-nigeria",
  ],
  [
    "Invoice",
    "A request for payment. It identifies the work or goods supplied, the amount due and how to pay.",
    "Prepare an invoice",
    "/free-invoice-template-nigeria",
  ],
  [
    "NAFDAC",
    "National Agency for Food and Drug Administration and Control. Look for information about the specific product you handle.",
    "Organise a product enquiry",
    "/nafdac-preparation",
  ],
  [
    "NDPC",
    "Nigeria Data Protection Commission. You may see this name when reading about personal data and privacy.",
    "Find privacy guides",
    "/resources?q=data%20protection",
  ],
  [
    "NRS",
    "Nigeria Revenue Service. Identify the authority named on a tax notice before acting on it.",
    "Browse tax guides",
    "/resources?q=tax",
  ],
  [
    "PAYE",
    "Pay As You Earn. A term used in connection with tax on employment income. Check the period and authority named in the guidance.",
    "Browse payroll guidance",
    "/library?type=guidance&q=PAYE",
  ],
  [
    "Personal data",
    "Information that can identify a person, such as a customer's name alongside their phone number.",
    "Find privacy guidance",
    "/resources?q=data%20protection",
  ],
  [
    "Purchase order",
    "A buyer's record of goods or services ordered from a supplier. An order number helps match a delivery and an invoice.",
    "Find a purchase order",
    "/library?type=template&q=purchase%20order",
  ],
  [
    "Quotation",
    "An offer to supply work or goods at a stated price. Include what the price covers and how long it stands.",
    "Prepare a quotation",
    "/quotation-template-nigeria",
  ],
  [
    "Receipt",
    "A record of money received. A part-payment receipt shows the amount paid on that occasion.",
    "Find a receipt",
    "/library?type=template&q=receipt",
  ],
  [
    "Statement of account",
    "A list of a customer's invoices, payments and remaining balances over time. Match each payment to its invoice.",
    "Explore sales documents",
    "/library?type=template&q=invoice",
  ],
  [
    "Tax ID",
    "A tax identification number, sometimes called a TIN. Use the official source to look up or confirm a number.",
    "Find Tax ID guidance",
    "/resources?q=tax%20ID",
  ],
  [
    "Turnover",
    "A measure of sales over a period. Check the definition and dates used by the form you are filling in.",
    "Browse tax guides",
    "/resources?q=tax",
  ],
  [
    "VAT",
    "Value Added Tax. An invoice can show this separately where applicable. Check the current official guidance for your case.",
    "Browse tax guidance",
    "/library?type=guidance&q=VAT",
  ],
];

export function BusinessTerms() {
  const [query, setQuery] = useState("");
  const found = terms.filter(([term, definition]) => matchesClientSearch(term + " " + definition, query));
  return (
    <>
      <label htmlFor="terms-search" className="font-medium">
        Find a term or abbreviation
      </label>
      <div className="mt-2 flex gap-2">
        <input
          className="field min-w-0"
          id="terms-search"
          type="search"
          maxLength={80}
          placeholder="Try CAC, deposit or invoice"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            setQuery("");
            document.getElementById("terms-search")?.focus();
          }}
        >
          Clear
        </button>
      </div>
      <p role="status" className="mt-3 text-sm text-muted-foreground">
        {found.length === 0
          ? "No matches. Try fewer words or clear the search."
          : formatCount(found.length) + (found.length === 1 ? " term" : " terms")}
      </p>
      <dl
        className="mt-5 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2"
        data-testid="glossary-terms"
      >
        {found.map(([term, definition, action, href]) => (
          <div className="flex flex-col bg-card p-5" key={term}>
            <dt className="font-display text-2xl">{term}</dt>
            <dd className="mt-1 flex grow flex-col items-start gap-3">
              <p className="grow leading-relaxed text-muted-foreground">{definition}</p>
              <PublicLink
                className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
                href={href}
              >
                {action}
              </PublicLink>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
