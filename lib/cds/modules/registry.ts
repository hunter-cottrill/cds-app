import { diagnosisGapModule } from "./diagnosisGap";
import { qualityMeasureModule } from "./qualityMeasure";
import { labDrivenSuspectModule } from "./labDrivenSuspect";
import { suspectConditionModule } from "./suspectCondition";
import type { InsightModule } from "./types";

// problem-reconcile and med-safety are not registered — both need reads
// (medications, prior encounters) the SDK doesn't expose. med-safety will
// come back as an event-triggered module (order_select/order_sign), not
// through this encounter_open-keyed engine.
export const MODULE_REGISTRY: InsightModule[] = [
  diagnosisGapModule,
  qualityMeasureModule,
  labDrivenSuspectModule,
  suspectConditionModule,
];

export function getEnabledModules(): InsightModule[] {
  return MODULE_REGISTRY.filter((module) => module.enabled);
}

export function getModule(id: string): InsightModule | undefined {
  return MODULE_REGISTRY.find((module) => module.id === id);
}
