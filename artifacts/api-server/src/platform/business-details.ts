import { environment } from "./settings";

/**
 * Valo's business details as its receipts name them (docs/architecture/live-payments.md, slice 2a; PAY-009): the
 * name the business is registered under, its registered number, one line of its address, and an email address or
 * a telephone number to reach it. They come from the server's settings, never from the repository, and are read
 * together: all four, each one line of 2 to 200 printable characters, or none.
 */
export type BusinessDetails = { name: string; registration: string; address: string; contact: string };

/** The setting each detail is read from. */
export const BUSINESS_DETAIL_SETTINGS = {
  name: "VALO_BUSINESS_NAME",
  registration: "VALO_BUSINESS_REGISTRATION",
  address: "VALO_BUSINESS_ADDRESS",
  contact: "VALO_BUSINESS_CONTACT",
} as const;

// One line of printable characters: no control or format character and no line or paragraph separator.
const ONE_LINE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{2,200}$/u;

/** The four details, or null unless every one is set as one line. Only a test passes settings. */
export function businessDetails(
  env: Record<string, string | undefined> = environment(),
): BusinessDetails | null {
  const details: Partial<BusinessDetails> = {};
  for (const [key, name] of Object.entries(BUSINESS_DETAIL_SETTINGS) as [keyof BusinessDetails, string][]) {
    const value = (env[name] ?? "").trim();
    if (!ONE_LINE.test(value)) return null;
    details[key] = value;
  }
  return details as BusinessDetails;
}

/**
 * The line a receipt names its seller with. A message names its seller without the contact, since a message holds
 * no address of any kind (docs/architecture/messages.md); the receipt it points to gives it.
 */
export function sellerLine(details: BusinessDetails, contact = true) {
  const seller = `Sold by ${details.name}, registered number ${details.registration}, ${details.address}.`;
  return contact ? `${seller} Contact: ${details.contact}.` : seller;
}
