import { industryName } from "@/lib/library-filters";

const INDUSTRY_TITLES: Record<string, string> = {
  "retail-wholesale": "Retail and wholesale",
  "e-commerce": "E-commerce and online sales",
  "import-export": "Import and export",
  "packaged-food-manufacturing": "Packaged food manufacturing",
  "restaurants-hospitality": "Restaurants and hospitality",
  "technology-software": "Technology and software",
  "general-manufacturing": "General manufacturing",
  "professional-services": "Professional services",
  "logistics-delivery": "Logistics and delivery",
  "cosmetics-personal-care": "Cosmetics and personal care",
  "health-wellness": "Health and wellness",
  "agriculture-agribusiness": "Agriculture and agribusiness",
  "fashion-tailoring": "Fashion and tailoring",
  "education-training": "Education and training",
  "media-creative": "Media and creative services",
  "real-estate-property": "Real estate and property",
  "beauty-personal-services": "Beauty and personal services",
  "automotive-repairs": "Automotive and repairs",
  "cleaning-facilities": "Cleaning and facilities",
  "events-catering": "Events and catering",
  construction: "Construction",
};

const INDUSTRY_DESCRIPTIONS: Record<string, string> = {
  "packaged-food-manufacturing": "Snacks, drinks, spices, bottled water, and packaged foods.",
  "restaurants-hospitality": "Restaurants, cafés, lounges, hotels, and catering businesses.",
  "retail-wholesale": "Shops, market stalls, supermarkets, distributors, and wholesalers.",
  "technology-software": "Software studios, app developers, IT support, and digital platforms.",
  "general-manufacturing": "Workshops, factories, and makers of finished physical goods.",
  construction: "Contractors, builders, civil works, and renovation businesses.",
  "professional-services": "Consultants, accountants, agencies, and advisory firms.",
  "import-export": "Importers, exporters, and cross-border trading businesses.",
  "e-commerce": "Online stores, Instagram/WhatsApp sellers, and marketplace merchants.",
  "logistics-delivery": "Dispatch riders, courier fleets, haulage, and warehousing.",
  "cosmetics-personal-care": "Skincare, soaps, creams, hair products, and toiletries.",
  "health-wellness": "Pharmacies, clinics, laboratories, gyms, and wellness centres.",
  "agriculture-agribusiness": "Farms, agro-processing, poultry, fisheries, and produce trade.",
  "fashion-tailoring": "Tailors, ready-to-wear labels, fabric traders, and boutiques.",
  "education-training": "Private schools, coaching centres, tutors, and vocational institutes.",
  "media-creative": "Design studios, photography, video production, and PR agencies.",
  "real-estate-property": "Property managers, estate agents, rentals, and developers.",
  "beauty-personal-services": "Salons, barbershops, spas, and grooming studios.",
  "automotive-repairs": "Mechanics, auto-parts dealers, panel beaters, and car washes.",
  "cleaning-facilities": "Janitorial services, laundry, fumigation, and facility care.",
  "events-catering": "Event planners, caterers, rentals, and hospitality vendors.",
};

/** Clean display label for an industry slug without requiring a network lookup. */
export function formatIndustrySlug(slug: string): string {
  return INDUSTRY_TITLES[slug] ?? industryName(slug.replaceAll("-", " "));
}

/** Concise plain-English subtitle for an industry directory card, when known. */
export function industryShortDescription(slug: string): string | undefined {
  return INDUSTRY_DESCRIPTIONS[slug];
}
