import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getVocabulary } from "@/lib/cds/vocab/registry";
import { getModule } from "@/lib/cds/modules/registry";
import type {
  CategoryGroup,
  DetectedCandidate,
  EvaluateRequest,
  EvaluateResponse,
  InsightCategory,
  Suggestion,
} from "@/lib/cds/types";

// Server-only — never exposed to the client bundle (no NEXT_PUBLIC_ prefix).
const client = new Anthropic();

const RankedCodeSchema = z.object({
  code: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  rationale: z.string(),
});
const RankingOutputSchema = z.object({
  selections: z.array(RankedCodeSchema).max(3),
});

const MapExplainItemSchema = z.object({
  code: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  rationale: z.string(),
});
const MapExplainOutputSchema = z.object({
  items: z.array(MapExplainItemSchema),
});

export async function POST(request: Request) {
  let body: EvaluateRequest;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body?.encounterId || !Array.isArray(body.enabledCategories)) {
    return NextResponse.json({ error: "Malformed evaluate request" }, { status: 400 });
  }

  const groups: CategoryGroup[] = await Promise.all(
    body.enabledCategories.map((category) => evaluateCategory(category, body))
  );

  return NextResponse.json({ groups } satisfies EvaluateResponse);
}

async function evaluateCategory(
  category: InsightCategory,
  req: EvaluateRequest
): Promise<CategoryGroup> {
  const insightModule = getModule(category);
  const emptyGroup: CategoryGroup = {
    category,
    title: insightModule?.title ?? category,
    triggerReason: "",
    suggestions: [],
  };

  // Degrade gracefully: an unknown/disabled category, a missing vocabulary,
  // an empty shortlist/candidate list, or any LLM failure all produce an
  // empty group rather than a 500 — the affected category just surfaces
  // nothing.
  if (!insightModule || !insightModule.writeback) return emptyGroup;

  try {
    const vocabulary = getVocabulary(insightModule.vocabulary);
    if (!vocabulary) return emptyGroup;

    const triggerReason = insightModule.triggerReason({
      chiefComplaint: req.encounter.chiefComplaint,
      existingDiagnoses: req.encounter.existingDiagnoses,
      existingCpts: req.encounter.existingCpts,
      isSigned: req.encounter.isSigned,
      problems: req.patient.problems,
      labs: req.patient.labs,
    });

    const suggestions =
      insightModule.llmRole === "map-explain"
        ? await evaluateMapExplain(insightModule.id, req, vocabulary)
        : await evaluateRank(insightModule.id, req, vocabulary);

    return { category: insightModule.id, title: insightModule.title, triggerReason, suggestions };
  } catch (error) {
    console.error(`[cds/evaluate] category "${category}" failed`, error);
    return emptyGroup;
  }
}

// "rank" modules (diagnosis-gap): retrieve a shortlist from free text, let
// the LLM select from it — it may only choose codes on the list, never
// invent one.
async function evaluateRank(
  categoryId: InsightCategory,
  req: EvaluateRequest,
  vocabulary: ReturnType<typeof getVocabulary> & {}
): Promise<Suggestion[]> {
  const shortlist = vocabulary.retrieve(req.encounter.chiefComplaint, 8);
  if (shortlist.length === 0) return [];

  const response = await client.messages.parse({
    model: "claude-opus-4-8",
    max_tokens: 2048,
    system:
      "You select diagnosis codes for a clinical decision support tool used by a " +
      "licensed provider. You may ONLY select codes that appear in the numbered " +
      "shortlist below — never invent a code or modify one. Select at most 3 " +
      "codes that best match the chief complaint. If nothing on the list fits " +
      "well, select none. The provider makes the final decision; you are only " +
      "narrowing the list.",
    messages: [
      {
        role: "user",
        content:
          `Chief complaint: "${req.encounter.chiefComplaint}"\n\n` +
          `Shortlist (system: ${vocabulary.system}):\n` +
          shortlist.map((entry, i) => `${i + 1}. ${entry.code} — ${entry.description}`).join("\n"),
      },
    ],
    output_config: { format: zodOutputFormat(RankingOutputSchema) },
  });

  const selections = response.parsed_output?.selections ?? [];

  return selections.flatMap((selection) => {
    // Membership enforcement: drop anything the LLM returned that isn't a
    // real vocabulary entry, and dedupe against codes already on the chart.
    const entry = vocabulary.lookup(selection.code);
    if (!entry) return [];
    if (req.encounter.existingDiagnoses.includes(entry.code)) return [];

    const suggestion: Suggestion = {
      id: `${categoryId}-${entry.code}`,
      category: categoryId,
      code: entry.code,
      system: entry.system,
      display: entry.description,
      rationale: selection.rationale,
      confidence: selection.confidence,
      evidenceStrength: "inferred",
      supportingEvidence: [`Chief complaint: "${req.encounter.chiefComplaint}"`],
      writeback: getModule(categoryId)?.writeback ?? null,
      source: "llm",
    };
    return [suggestion];
  });
}

// "map-explain" modules (quality-measure, lab-driven-suspect,
// suspect-condition): the Worker already determined the candidate code(s)
// deterministically — evidenceStrength is "confirmed-data", not "inferred".
// The LLM's only job is to phrase a rationale + confidence for a candidate
// it did not choose; membership enforcement still applies (defense-in-depth
// against a bug in our own detection code, not against LLM invention).
async function evaluateMapExplain(
  categoryId: InsightCategory,
  req: EvaluateRequest,
  vocabulary: ReturnType<typeof getVocabulary> & {}
): Promise<Suggestion[]> {
  const candidates: DetectedCandidate[] = req.detectedCandidates?.[categoryId] ?? [];

  const validCandidates = candidates.flatMap((candidate) => {
    const entry = vocabulary.lookup(candidate.code);
    if (!entry) return [];
    if (req.encounter.existingDiagnoses.includes(entry.code)) return [];
    return [{ candidate, entry }];
  });
  if (validCandidates.length === 0) return [];

  const response = await client.messages.parse({
    model: "claude-opus-4-8",
    max_tokens: 2048,
    system:
      "You write clinical rationales for a decision support tool used by a licensed " +
      "provider. Each candidate code below was already selected deterministically by " +
      "code, not by you — you must NOT change, remove, or add codes. Return exactly " +
      "one item per candidate, using its exact code, with a one-to-two sentence " +
      "rationale grounded only in the evidence given, and a confidence level.",
    messages: [
      {
        role: "user",
        content: validCandidates
          .map(
            ({ candidate, entry }, i) =>
              `${i + 1}. Code: ${entry.code} — ${entry.description}\n   Evidence: ${candidate.evidence.join("; ")}`
          )
          .join("\n"),
      },
    ],
    output_config: { format: zodOutputFormat(MapExplainOutputSchema) },
  });

  const items = response.parsed_output?.items ?? [];
  const itemsByCode = new Map(items.map((item) => [item.code, item]));

  return validCandidates.flatMap(({ candidate, entry }) => {
    const item = itemsByCode.get(entry.code);
    if (!item) return [];

    const suggestion: Suggestion = {
      id: `${categoryId}-${entry.code}`,
      category: categoryId,
      code: entry.code,
      system: entry.system,
      display: entry.description,
      rationale: item.rationale,
      confidence: item.confidence,
      evidenceStrength: "confirmed-data",
      supportingEvidence: candidate.evidence,
      writeback: getModule(categoryId)?.writeback ?? null,
      source: "llm",
    };
    return [suggestion];
  });
}
