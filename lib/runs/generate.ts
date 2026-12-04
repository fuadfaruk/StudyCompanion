import { and, eq } from "drizzle-orm";
import { randomId } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import {
  conceptState,
  concepts,
  itemVerifications,
  items,
  runItems,
  runs,
  topics,
  type CompositionSlot,
  type ConceptRow,
  type ItemRow,
  type RunRow,
} from "@/lib/db/schema";
import { assertBudget, estimateGenerationCost } from "@/lib/ai/cost";
import { assertAiActive, isAiHalted } from "@/lib/ai/control";
import { AiHaltedError, isRateLimitError } from "@/lib/ai/retry";
import { generateItemBatch } from "@/lib/ai/tasks/generator";
import { verifyItem } from "@/lib/ai/tasks/verifier";
import { questionItemSchema, type QuestionItem } from "@/lib/ai/schemas";
import { fingerprintStem, isNearDuplicate } from "@/lib/items/fingerprint";
import type { GeneratorConcept } from "@/lib/ai/tasks/prompts";
import { debugLog } from "@/lib/debug/server";

export type GenerationProgress = {
  stage: "plan" | "generate" | "verify" | "repair" | "bank" | "save" | "done" | "error";
  message: string;
  percent: number;
  itemCount?: number;
};

type ProgressFn = (event: GenerationProgress) => void;

type AcceptedEntry = {
  slotIndex: number;
  item: QuestionItem;
  verifierNotes: string;
  verdict: "pass" | "fix" | "bank";
  bankItemId?: string;
};

const globalForLocks = globalThis as typeof globalThis & {
  __studyCompanionGeneration?: Map<string, Promise<RunRow>>;
};

function locks(): Map<string, Promise<RunRow>> {
  if (!globalForLocks.__studyCompanionGeneration) {
    globalForLocks.__studyCompanionGeneration = new Map();
  }
  return globalForLocks.__studyCompanionGeneration;
}

function minimumItems(kind: RunRow["kind"]): number {
  if (kind === "calibration_1" || kind === "calibration_2") return 6;
  if (kind === "repair") return 3;
  if (kind === "boss") return 6;
  return 4;
}

function conceptMap(rows: ConceptRow[]): Map<string, ConceptRow> {
  return new Map(rows.map((row) => [row.id, row]));
}

function resolveConceptId(
  generatedId: string,
  slot: CompositionSlot,
  all: ConceptRow[],
  byId: Map<string, ConceptRow>,
): string {
  if (byId.has(generatedId)) return generatedId;
  const byName = all.find(
    (concept) => concept.name.toLowerCase() === generatedId.toLowerCase(),
  );
  return byName?.id ?? slot.concept_id;
}

function normalizeItemForSlot(
  raw: QuestionItem,
  slot: CompositionSlot,
  allConcepts: ConceptRow[],
  byId: Map<string, ConceptRow>,
  languages: string[],
): QuestionItem | null {
  const conceptId = resolveConceptId(raw.concept_id, slot, allConcepts, byId);
  if (!byId.has(conceptId)) return null;
  if (raw.kind === "coding" && (!raw.language || !languages.includes(raw.language))) {
    return null;
  }
  const candidate = { ...raw, concept_id: conceptId };
  const parsed = questionItemSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function isDuplicate(
  item: QuestionItem,
  fingerprintSet: Set<string>,
  stems: string[],
): boolean {
  const fingerprint = fingerprintStem(item.stem);
  if (fingerprintSet.has(fingerprint)) return true;
  return isNearDuplicate(item.stem, stems);
}

async function verifyCandidate(input: {
  item: QuestionItem;
  conceptName: string;
  topicTitle: string;
  slot: CompositionSlot;
  allConcepts: ConceptRow[];
  byId: Map<string, ConceptRow>;
  languages: string[];
  fingerprintSet: Set<string>;
  stems: string[];
  progress?: ProgressFn;
  basePercent: number;
}): Promise<{ item: QuestionItem; verdict: "pass" | "fix"; notes: string } | null> {
  try {
    const verification = await verifyItem({
      item: input.item,
      conceptName: input.conceptName,
      topicTitle: input.topicTitle,
    });
    debugLog({
      level: verification.verdict === "reject" ? "warn" : "info",
      scope: "run",
      event: "verify.result",
      message: `${verification.verdict}: ${input.conceptName}`,
      data: {
        concept: input.conceptName,
        kind: input.item.kind,
        difficulty: input.item.difficulty,
        verdict: verification.verdict,
        notes: verification.notes,
      },
    });
    input.progress?.({
      stage: "verify",
      message: `Verifier: ${verification.verdict} — ${input.conceptName}`,
      percent: input.basePercent,
    });
    if (verification.verdict === "reject") return null;
    let accepted = input.item;
    if (verification.verdict === "fix" && verification.corrected_item) {
      const corrected = normalizeItemForSlot(
        verification.corrected_item,
        input.slot,
        input.allConcepts,
        input.byId,
        input.languages,
      );
      if (corrected && !isDuplicate(corrected, input.fingerprintSet, input.stems)) {
        accepted = corrected;
      } else if (isDuplicate(corrected ?? verification.corrected_item, input.fingerprintSet, input.stems)) {
        return null;
      }
    }
    if (isDuplicate(accepted, input.fingerprintSet, input.stems)) return null;
    return { item: accepted, verdict: verification.verdict, notes: verification.notes };
  } catch (error) {
    if (error instanceof AiHaltedError || isAiHalted()) {
      throw error instanceof AiHaltedError
        ? error
        : new AiHaltedError("AI requests were stopped.");
    }
    if (isRateLimitError(error)) throw error;
    debugLog({
      level: "warn",
      scope: "run",
      event: "verify.error",
      message: `Verification failed for ${input.conceptName}`,
      error,
      data: {
        concept: input.conceptName,
        kind: input.item.kind,
        difficulty: input.item.difficulty,
      },
    });
    input.progress?.({
      stage: "verify",
      message: `Verification failed for ${input.conceptName}: ${error instanceof Error ? error.message : "unknown error"}`,
      percent: input.basePercent,
    });
    return null;
  }
}

function loadItemById(id: string): ItemRow | null {
  return getDb().select().from(items).where(eq(items.id, id)).get() ?? null;
}

export async function prepareRun(runId: string, progress?: ProgressFn): Promise<RunRow> {
  const existingLock = locks().get(runId);
  if (existingLock) {
    try {
      debugLog({
        scope: "run",
        event: "prepare.joined",
        message: `Joined an in-flight preparation for ${runId}`,
        data: { runId },
      });
      return await existingLock;
    } catch (error) {
      if (!(error instanceof AiHaltedError)) throw error;
      // A stop cancelled the previous job; an explicit retry may start a fresh one.
      const replacement = locks().get(runId);
      if (replacement && replacement !== existingLock) return replacement;
    }
  }
  const job = prepareRunUnlocked(runId, progress)
    .catch((error) => {
      const halted = error instanceof AiHaltedError || isAiHalted();
      const message = halted
        ? "Stopped. No more AI requests were sent; retry generation when ready."
        : isRateLimitError(error)
          ? `${error instanceof Error ? error.message : "Provider rate limit reached."} The run stopped early; retry generation after a short wait.`
          : `Generation failed: ${error instanceof Error ? error.message : "unknown error"}. Retry generation when ready.`;
      // Persist the failure so a page reload or SSE reconnect cannot silently
      // restart generation without an explicit retry.
      getDb()
        .update(runs)
        .set({ status: "failed", error: message })
        .where(eq(runs.id, runId))
        .run();
      debugLog({
        level: "error",
        scope: "run",
        event: "prepare.error",
        message: `Run ${runId} preparation failed`,
        error,
        data: { runId },
      });
      throw error;
    })
    .finally(() => {
      if (locks().get(runId) === job) locks().delete(runId);
    });
  locks().set(runId, job);
  return job;
}

async function prepareRunUnlocked(runId: string, progress?: ProgressFn): Promise<RunRow> {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) throw new Error("Run not found.");
  if (["ready", "active", "submitted", "grading", "complete"].includes(run.status)) {
    debugLog({
      scope: "run",
      event: "prepare.skip",
      message: `Run ${runId} is already ${run.status}`,
      data: { runId, status: run.status },
    });
    progress?.({ stage: "done", message: "Run is already prepared.", percent: 100 });
    return run;
  }
  const topicRow = db.select().from(topics).where(eq(topics.id, run.topic_id)).get();
  if (!topicRow) throw new Error("Topic not found.");
  debugLog({
    scope: "run",
    event: "prepare.start",
    message: `Preparing ${run.kind} run ${run.id}`,
    data: {
      runId: run.id,
      topicId: run.topic_id,
      topicTitle: topicRow.title,
      kind: run.kind,
      status: run.status,
    },
  });

  if (run.status === "failed") {
    db.update(runs).set({ status: "generating", error: null }).where(eq(runs.id, runId)).run();
  }

  const allConcepts = db.select().from(concepts).where(eq(concepts.topic_id, run.topic_id)).all();
  const byId = conceptMap(allConcepts);
  const stateMap = new Map(
    db
      .select()
      .from(conceptState)
      .all()
      .filter((state) => byId.has(state.concept_id))
      .map((state) => [state.concept_id, state]),
  );
  const slots = run.config_json.slots ?? [];
  const languages = run.config_json.allowed_languages ?? [];
  const existingItems = db.select().from(items).where(eq(items.topic_id, run.topic_id)).all();
  const fingerprintSet = new Set(existingItems.map((item) => item.fingerprint));
  const stems = existingItems.map((item) => item.stem);
  const usedItemIds = new Set<string>();
  if (run.kind === "repair" && run.config_json.source_run_id) {
    const sourceItems = db
      .select({ item_id: runItems.item_id })
      .from(runItems)
      .where(eq(runItems.run_id, run.config_json.source_run_id))
      .all();
    for (const sourceItem of sourceItems) usedItemIds.add(sourceItem.item_id);
  }

  progress?.({ stage: "plan", message: "Mapping the run plan…", percent: 5 });
  progress?.({ stage: "generate", message: "Checking the verified bank first…", percent: 10 });

  const entries: Array<{ slotIndex: number; item: ItemRow }> = [];
  const slotsToGenerate: Array<{ slotIndex: number; slot: CompositionSlot }> = [];

  for (const [slotIndex, slot] of slots.entries()) {
    if (slot.bank_item_id) {
      const bank = loadItemById(slot.bank_item_id);
      if (bank?.verified && !usedItemIds.has(bank.id)) {
        usedItemIds.add(bank.id);
        entries.push({ slotIndex, item: bank });
        continue;
      }
    }
    slotsToGenerate.push({ slotIndex, slot });
  }

  debugLog({
    scope: "run",
    event: "prepare.plan",
    message: `${slots.length} slot(s), ${entries.length} from bank, ${slotsToGenerate.length} to generate`,
    data: {
      runId: run.id,
      kind: run.kind,
      languages,
      conceptCount: allConcepts.length,
      concepts: allConcepts.map((concept) => ({
        id: concept.id,
        name: concept.name,
        difficulty_band: concept.difficulty_band,
      })),
      slots,
      bankPrefilled: entries.length,
      toGenerate: slotsToGenerate.length,
    },
  });

  const accepted: AcceptedEntry[] = [];

  if (slotsToGenerate.length > 0) {
    assertAiActive();
    const estimate = estimateGenerationCost(
      `${topicRow.title} ${topicRow.scope_summary} ${topicRow.focus_prompt ?? ""} ${topicRow.notes_md ?? ""}`,
      slotsToGenerate.length * 2,
    );
    assertBudget(estimate, "This run");
    const conceptsForPrompt: GeneratorConcept[] = allConcepts.map((concept) => {
      const state = stateMap.get(concept.id);
      return {
        id: concept.id,
        name: concept.name,
        description: concept.description,
        difficulty_band: concept.difficulty_band,
        ability: state?.ability ?? 1000,
        misconceptions: state?.misconception_tags_json ?? [],
      };
    });

    let generated: QuestionItem[] = [];
    try {
      assertAiActive();
      debugLog({
        scope: "run",
        event: "generate.batch.start",
        message: `Generating ${slotsToGenerate.length} item(s) in one batch`,
        data: {
          runId: run.id,
          slots: slotsToGenerate.map(({ slot }) => slot),
          conceptCount: conceptsForPrompt.length,
          fingerprintCount: fingerprintSet.size,
          languages,
        },
      });
      generated = await generateItemBatch({
        topicTitle: topicRow.title,
        scopeSummary: topicRow.scope_summary,
        focusPrompt: topicRow.focus_prompt,
        notes: topicRow.notes_md,
        concepts: conceptsForPrompt,
        slots: slotsToGenerate.map(({ slot }) => slot),
        fingerprints: [...fingerprintSet],
        languages,
      });
      debugLog({
        scope: "run",
        event: "generate.batch.result",
        message: `Generator returned ${generated.length} item(s) for ${slotsToGenerate.length} slot(s)`,
        data: {
          runId: run.id,
          requested: slotsToGenerate.length,
          received: generated.length,
          items: generated.map((item) => ({
            concept_id: item.concept_id,
            kind: item.kind,
            difficulty: item.difficulty,
            stem: item.stem,
          })),
        },
      });
    } catch (error) {
      if (error instanceof AiHaltedError || isAiHalted()) {
        throw error instanceof AiHaltedError
          ? error
          : new AiHaltedError("AI requests were stopped.");
      }
      // A rate limit should pause the whole run, not fan out into per-item calls.
      if (isRateLimitError(error)) throw error;
      debugLog({
        level: "error",
        scope: "run",
        event: "generate.batch.error",
        message: "Batch generation failed; falling back to per-item repair",
        error,
        data: { runId: run.id, requested: slotsToGenerate.length },
      });
      progress?.({
        stage: "generate",
        message: `Batch generation failed: ${error instanceof Error ? error.message : "unknown error"}. Trying per-item repair…`,
        percent: 30,
      });
    }

    progress?.({
      stage: "verify",
      message: `Verifying ${Math.min(generated.length, slotsToGenerate.length)} generated items…`,
      percent: 40,
      itemCount: generated.length,
    });

    const usedSlots = new Set<number>();
    for (const [index, raw] of generated.entries()) {
      assertAiActive();
      const target = slotsToGenerate[index] ?? slotsToGenerate.find((entry) => !usedSlots.has(entry.slotIndex));
      if (!target || usedSlots.has(target.slotIndex)) continue;
      usedSlots.add(target.slotIndex);
      const normalized = normalizeItemForSlot(raw, target.slot, allConcepts, byId, languages);
      if (!normalized) {
        debugLog({
          level: "warn",
          scope: "run",
          event: "item.normalized.rejected",
          message: `Generated item could not be normalized into slot ${target.slot.concept_name}`,
          data: {
            runId: run.id,
            slot: target.slot,
            concept_id: raw.concept_id,
            kind: raw.kind,
            language: raw.language,
          },
        });
        continue;
      }
      if (isDuplicate(normalized, fingerprintSet, stems)) {
        debugLog({
          level: "warn",
          scope: "run",
          event: "item.duplicate.rejected",
          message: `Generated item duplicated an existing stem`,
          data: { runId: run.id, concept: target.slot.concept_name, stem: normalized.stem },
        });
        continue;
      }
      const verified = await verifyCandidate({
        item: normalized,
        conceptName: target.slot.concept_name,
        topicTitle: topicRow.title,
        slot: target.slot,
        allConcepts,
        byId,
        languages,
        fingerprintSet,
        stems,
        progress,
        basePercent: 40 + Math.round(((index + 1) / Math.max(1, generated.length)) * 25),
      });
      if (!verified) continue;
      fingerprintSet.add(fingerprintStem(verified.item.stem));
      stems.push(verified.item.stem);
      accepted.push({
        slotIndex: target.slotIndex,
        item: verified.item,
        verifierNotes: verified.notes,
        verdict: verified.verdict === "fix" ? "fix" : "pass",
      });
    }

    const acceptedSlots = new Set(accepted.map((entry) => entry.slotIndex));
    const stillMissing = slotsToGenerate.filter((entry) => !acceptedSlots.has(entry.slotIndex));
    let repairIndex = 0;
    for (const missing of stillMissing) {
      assertAiActive();
      repairIndex += 1;
      debugLog({
        level: "warn",
        scope: "run",
        event: "repair.start",
        message: `Repairing slot ${repairIndex}/${stillMissing.length} (${missing.slot.concept_name})`,
        data: { runId: run.id, slot: missing.slot },
      });
      progress?.({
        stage: "repair",
        message: `Repairing item ${repairIndex}/${stillMissing.length}…`,
        percent: 68 + Math.round((repairIndex / Math.max(1, stillMissing.length)) * 18),
      });
      try {
        const repaired = await generateItemBatch({
          topicTitle: topicRow.title,
          scopeSummary: topicRow.scope_summary,
          focusPrompt: topicRow.focus_prompt,
          notes: topicRow.notes_md,
          concepts: conceptsForPrompt,
          slots: [missing.slot],
          fingerprints: [...fingerprintSet],
          languages,
        });
        const raw = repaired[0];
        if (!raw) continue;
        const normalized = normalizeItemForSlot(raw, missing.slot, allConcepts, byId, languages);
        if (!normalized || isDuplicate(normalized, fingerprintSet, stems)) continue;
        const verified = await verifyCandidate({
          item: normalized,
          conceptName: missing.slot.concept_name,
          topicTitle: topicRow.title,
          slot: missing.slot,
          allConcepts,
          byId,
          languages,
          fingerprintSet,
          stems,
          progress,
          basePercent: 88,
        });
        if (!verified) continue;
        fingerprintSet.add(fingerprintStem(verified.item.stem));
        stems.push(verified.item.stem);
        accepted.push({
          slotIndex: missing.slotIndex,
          item: verified.item,
          verifierNotes: verified.notes,
          verdict: verified.verdict === "fix" ? "fix" : "pass",
        });
      } catch (error) {
        if (error instanceof AiHaltedError || isAiHalted()) {
          throw error instanceof AiHaltedError
            ? error
            : new AiHaltedError("AI requests were stopped.");
        }
        debugLog({
          level: "warn",
          scope: "run",
          event: "repair.error",
          message: `Repair failed for ${missing.slot.concept_name}`,
          error,
          data: { runId: run.id, slot: missing.slot },
        });
        continue;
      }
    }

    const acceptedSlotsAfterRepair = new Set(accepted.map((entry) => entry.slotIndex));
    const missingAfterRepair = slotsToGenerate.filter(
      (entry) => !acceptedSlotsAfterRepair.has(entry.slotIndex),
    );
    debugLog({
      scope: "run",
      event: "verify.summary",
      message: `${accepted.length} accepted, ${missingAfterRepair.length} still missing, ${entries.length} banked`,
      data: {
        runId: run.id,
        acceptedSlots: accepted.map((entry) => entry.slotIndex),
        missingSlots: missingAfterRepair.map((entry) => entry.slot),
        banked: entries.length,
      },
    });
    for (const missing of missingAfterRepair) {
      assertAiActive();
      progress?.({
        stage: "bank",
        message: `Filling ${missing.slot.concept_name} from the verified bank…`,
        percent: 92,
      });
      const bank = findBankItem(
        run.topic_id,
        missing.slot.concept_id,
        missing.slot.difficulty,
        missing.slot.kind,
        usedItemIds,
      );
      if (!bank) {
        debugLog({
          level: "warn",
          scope: "run",
          event: "bank.miss",
          message: `No verified bank item for slot ${missing.slot.concept_name}`,
          data: { runId: run.id, slot: missing.slot },
        });
        continue;
      }
      debugLog({
        scope: "run",
        event: "bank.fill",
        message: `Filled slot ${missing.slot.concept_name} from the verified bank`,
        data: { runId: run.id, slotIndex: missing.slotIndex, itemId: bank.id },
      });
      usedItemIds.add(bank.id);
      entries.push({ slotIndex: missing.slotIndex, item: bank });
    }
  }

  const totalItems = entries.length + accepted.length;
  const minimum = minimumItems(run.kind);
  if (totalItems < minimum) {
    const message = `Only ${totalItems} verified item${totalItems === 1 ? "" : "s"} could be produced; ${minimum} are required. No unverified content was shown.`;
    debugLog({
      level: "error",
      scope: "run",
      event: "minimum.not_met",
      message,
      data: {
        runId: run.id,
        kind: run.kind,
        totalItems,
        minimum,
        banked: entries.length,
        accepted: accepted.length,
        slots: slots.length,
      },
    });
    db.update(runs).set({ status: "failed", error: message }).where(eq(runs.id, runId)).run();
    progress?.({ stage: "error", message, percent: 100 });
    throw new Error(message);
  }

  assertAiActive();
  progress?.({ stage: "save", message: "Saving verified items…", percent: 96 });
  const now = Date.now();
  const ordered = [
    ...entries.map((entry) => ({ slotIndex: entry.slotIndex, itemRow: entry.item, accepted: null as AcceptedEntry | null })),
  ];
  db.transaction((tx) => {
    for (const entry of accepted) {
      const itemId = randomId("itm_");
      tx.insert(items)
        .values({
          id: itemId,
          topic_id: run.topic_id,
          concept_id: entry.item.concept_id,
          kind: entry.item.kind,
          difficulty: entry.item.difficulty,
          est_seconds: entry.item.est_seconds,
          stem: entry.item.stem,
          payload_json: entry.item.payload,
          answer_key_json: entry.item.answer_key,
          rationale: entry.item.rationale,
          explanation: entry.item.explanation,
          rubric_json: entry.item.rubric as unknown as Record<string, unknown>[],
          language: entry.item.language,
          fingerprint: fingerprintStem(entry.item.stem),
          verified: true,
          created_at: now,
        })
        .run();
      tx.insert(itemVerifications)
        .values({
          id: randomId("ver_"),
          item_id: itemId,
          verdict: entry.verdict,
          notes: entry.verifierNotes,
          verifier_slot: "verifier",
          created_at: now,
        })
        .run();
      ordered.push({
        slotIndex: entry.slotIndex,
        itemRow: {
          id: itemId,
          topic_id: run.topic_id,
          concept_id: entry.item.concept_id,
          kind: entry.item.kind,
          difficulty: entry.item.difficulty,
          est_seconds: entry.item.est_seconds,
          stem: entry.item.stem,
          payload_json: entry.item.payload,
          answer_key_json: entry.item.answer_key,
          rationale: entry.item.rationale,
          explanation: entry.item.explanation,
          rubric_json: entry.item.rubric as unknown as Record<string, unknown>[],
          language: entry.item.language,
          fingerprint: fingerprintStem(entry.item.stem),
          verified: true,
          seen_count: 0,
          last_seen_at: null,
          created_at: now,
        },
        accepted: null,
      });
    }
    ordered.sort((a, b) => a.slotIndex - b.slotIndex);
    for (const [position, entry] of ordered.entries()) {
      tx.insert(runItems)
        .values({
          id: randomId("ri_"),
          run_id: run.id,
          item_id: entry.itemRow.id,
          position,
          answer_json: null,
          hint_used: false,
          given_up: false,
          elapsed_ms: 0,
        })
        .run();
      tx.update(items)
        .set({ seen_count: entry.itemRow.seen_count + 1, last_seen_at: now })
        .where(eq(items.id, entry.itemRow.id))
        .run();
    }
    tx.update(runs)
      .set({
        status: "ready",
        error: null,
        batch_meta_json: {
          requested: slots.length,
          delivered: totalItems,
          generated: accepted.length,
          banked: entries.length,
          rejected: slots.length - totalItems,
        },
      })
      .where(eq(runs.id, run.id))
      .run();
  });

  debugLog({
    scope: "run",
    event: "prepare.ready",
    message: `Run ${run.id} ready with ${totalItems} item(s)`,
    data: {
      runId: run.id,
      kind: run.kind,
      totalItems,
      generated: accepted.length,
      banked: entries.length,
      requested: slots.length,
    },
  });
  progress?.({ stage: "done", message: "Run ready.", percent: 100, itemCount: totalItems });
  return db.select().from(runs).where(eq(runs.id, run.id)).get()!;
}

function findBankItem(
  topicId: string,
  conceptId: string,
  difficulty: number,
  kind: CompositionSlot["kind"] | undefined,
  used: Set<string>,
): ItemRow | null {
  const db = getDb();
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.topic_id, topicId), eq(items.concept_id, conceptId), eq(items.verified, true)))
    .all()
    .filter((row) => !used.has(row.id))
    .filter((row) => (kind ? row.kind === kind : true))
    .sort((a, b) => {
      const aDistance = Math.abs(a.difficulty - difficulty);
      const bDistance = Math.abs(b.difficulty - difficulty);
      if (aDistance !== bDistance) return aDistance - bDistance;
      return a.seen_count - b.seen_count;
    });
  return rows[0] ?? null;
}
