import type { Allergy, Medication } from "@vimconnect/app-sdk";
import { ALLERGY_MED_CLASSES } from "./allergyClasses";

export type MedSafetyConflict = {
  medicationName: string;
  allergyName: string;
  matchedClass?: string;
  evidence: string;
};

// Module 8 — med-safety: a deterministic drug-allergy cross-check, run from
// an event-triggered Worker handler (order_select/order_sign) rather than
// the encounter-context InsightModule/evaluateCds engine — an order isn't
// part of that engine's ModuleContext, and this check has no writeback
// target to offer (there's nothing to grant/deny; it's a flag, not a
// suggested code), so it doesn't fit that contract. Detection is plain code,
// same "deterministic evidence beats inference" guardrail as the lab
// thresholds and quality-measure rules — no LLM in the loop for a safety
// interlock.
export function detectDrugAllergyConflicts(
  medications: Medication[],
  allergies: Allergy[]
): MedSafetyConflict[] {
  const conflicts: MedSafetyConflict[] = [];

  for (const allergy of allergies) {
    const allergyName = allergy.allergyDetails?.name;
    if (!allergyName) continue;
    const normalizedAllergy = allergyName.toLowerCase();

    for (const med of medications) {
      const medName = med.medicationName;
      if (!medName) continue;
      const normalizedMed = medName.toLowerCase();

      const matchedClass = ALLERGY_MED_CLASSES.find(
        (cls) =>
          cls.keywords.some((kw) => normalizedAllergy.includes(kw)) &&
          cls.keywords.some((kw) => normalizedMed.includes(kw))
      );
      const directMatch =
        !matchedClass && (normalizedMed.includes(normalizedAllergy) || normalizedAllergy.includes(normalizedMed));

      if (!matchedClass && !directMatch) continue;

      conflicts.push({
        medicationName: medName,
        allergyName,
        matchedClass: matchedClass?.label,
        evidence: matchedClass
          ? `Documented ${allergyName} allergy; ${medName} is in the ${matchedClass.label} class.`
          : `Documented ${allergyName} allergy; ${medName} name-matches the allergen.`,
      });
    }
  }

  return conflicts;
}
