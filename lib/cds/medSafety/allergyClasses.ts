// Small curated cross-reactivity map — same "illustrative, not exhaustive"
// spirit as the ICD-10/CPT-II vocabulary subsets. Each class's keyword list
// is checked against BOTH an allergy's free-text name and a medication's
// free-text name; a class matching both sides is a same-class conflict
// (e.g. an allergy documented as "Penicillin" against an order for
// "Amoxicillin"). Not a substitute for a real drug-allergy interaction
// database — a real deployment would call one instead of this map.
export type AllergyMedClass = {
  id: string;
  label: string;
  keywords: string[];
};

export const ALLERGY_MED_CLASSES: AllergyMedClass[] = [
  {
    id: "penicillin",
    label: "Penicillins",
    keywords: ["penicillin", "pcn", "amoxicillin", "ampicillin", "augmentin", "dicloxacillin"],
  },
  {
    id: "cephalosporin",
    label: "Cephalosporins",
    keywords: ["cephalosporin", "cephalexin", "ceftriaxone", "cefdinir", "cefazolin"],
  },
  {
    id: "sulfa",
    label: "Sulfonamides",
    keywords: ["sulfa", "sulfamethoxazole", "bactrim", "sulfasalazine"],
  },
  {
    id: "nsaid",
    label: "NSAIDs",
    keywords: ["nsaid", "ibuprofen", "naproxen", "ketorolac", "aspirin"],
  },
  {
    id: "opioid",
    label: "Opioids",
    keywords: ["codeine", "morphine", "oxycodone", "hydrocodone", "tramadol"],
  },
];
