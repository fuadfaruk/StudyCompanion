export const JSON_ONLY_SYSTEM =
  "You are the content engine for StudyCompanion, a local learning app. " +
  "Follow the requested JSON shape exactly. Return only valid JSON, with no Markdown fences or commentary.";

export const ITEM_KIND_GUIDE = `
Allowed kinds and payloads:
- mcq: payload {"options":[{"id":"a","label":"..."}, ...]} (2-8 options), answer_key {"option_id":"a"}
- multi: payload {"options":[...]} (2-8), answer_key {"option_ids":["a","c"]} (at least 2 correct)
- numeric: payload {}, answer_key {"value":123,"tolerance":0.5}
- short: payload {}, answer_key {"accepted":["variant 1","variant 2"]}
- ordering: payload {"items":["step one","step two","step three"]}, answer_key {"order":[...same strings...]}
- conceptual: payload {}, answer_key {"key_points":["..."]}, rubric with 1-4 criteria
- coding: payload {"starter":"code","constraints":["..."]}, answer_key {"reference":"working reference solution"}, language one of js|ts|python, rubric with 3-4 criteria (correctness, edge cases, complexity, clarity)

Rubric criteria are objects with exactly this shape:
{"criterion":"short label","description":"what a correct answer must demonstrate","weight":1}
Always include description, even when it repeats the label. Use [] for kinds that do not need a rubric.

Every item needs: concept_id (one of the supplied ids), kind, difficulty (1-5), est_seconds, stem, payload, answer_key,
rationale (why the key is correct), explanation (learner-facing), rubric, misconceptions (short tags), language (null unless coding).
Make each item unambiguous and self-contained. Never mention the concept name or graph position in the stem.
Do not claim code was executed. Coding items are reviewed against the rubric, not run.
`;

export type GeneratorSlot = {
  concept_id: string;
  concept_name: string;
  difficulty: number;
  kind?: string;
  reason?: string;
};

export type GeneratorConcept = {
  id: string;
  name: string;
  description: string;
  difficulty_band: number;
  ability: number;
  misconceptions: string[];
};

export function generatorPrompt(input: {
  topicTitle: string;
  scopeSummary: string;
  focusPrompt?: string | null;
  notes?: string | null;
  concepts: GeneratorConcept[];
  slots: GeneratorSlot[];
  fingerprints: string[];
  languages: string[];
}): string {
  const notes = (input.notes ?? "").slice(0, 6000);
  return `Create exactly ${input.slots.length} verified-style learning items for the topic "${input.topicTitle}".

Scope: ${input.scopeSummary}
Learner focus: ${input.focusPrompt || "none"}
Pasted notes (may be partial; do not invent citations): ${notes || "none"}

Concepts available (use only these ids):
${JSON.stringify(input.concepts, null, 2)}

Composition slots (produce one item per slot, in this order):
${JSON.stringify(input.slots, null, 2)}

Learner ability is Elo-like; 1000 is the starting point. Target item difficulty follows the slot. Prefer productive struggle, not trivia.
Coding items are allowed only for these languages: ${input.languages.join(", ") || "none"}.
Avoid duplicating any of these normalized stem fingerprints: ${input.fingerprints.slice(0, 80).join(", ") || "none"}.

${ITEM_KIND_GUIDE}

Return {"items":[...]} with exactly ${input.slots.length} items.`;
}

export type VerifierInput = {
  item: unknown;
  conceptName: string;
  topicTitle: string;
};

export function verifierPrompt(input: VerifierInput): string {
  return `Independently solve and audit this learning item for the topic "${input.topicTitle}" (concept: ${input.conceptName}).

Item:
${JSON.stringify(input.item, null, 2)}

Check:
1. Solve it yourself before comparing to answer_key.
2. Verify there is exactly one defensible answer, or that all accepted variants are correct.
3. Check that the difficulty, est_seconds, and rubric are plausible.
4. For coding items, verify the reference solution is correct and the rubric criteria are meaningful.
5. Reject ambiguous, broken, duplicate-looking, or under-specified items.

Return {"verdict":"pass"|"fix"|"reject","notes":"short reason","corrected_item": optional full corrected item}
Only include corrected_item when verdict is "fix".`;
}

export type GradeInputItem = {
  item_id: string;
  stem: string;
  kind: string;
  rubric: unknown;
  reference?: string;
  answer: unknown;
  confidence?: string | null;
  given_up: boolean;
};

export function graderPrompt(input: { topicTitle: string; items: GradeInputItem[] }): string {
  return `Grade these learner responses for the topic "${input.topicTitle}".

Use a 0-3 rubric for each item:
0 = blank, given up, or unrelated/nonsense
1 = partial understanding with a major gap
2 = mostly correct with a minor gap
3 = correct and sufficiently complete

Be consistent and do not reward confident-sounding but incorrect answers. For coding, review the response against the reference solution and rubric; never claim it was executed.

Items:
${JSON.stringify(input.items, null, 2)}

Return {"items":[{"item_id":"...","grade":0-3,"criteria":[{"criterion":"...","met":true,"note":"..."}],"misconceptions":["..."],"feedback":"one or two sentences"}]}`;
}

export function coachPrompt(input: {
  topicTitle: string;
  score: number;
  maxScore: number;
  items: Array<{
    concept: string;
    kind: string;
    grade: number | null;
    confidence: string | null;
    givenUp: boolean;
    hintUsed: boolean;
    timeRatio: number;
    feedback?: string | null;
    misconceptions: string[];
  }>;
}): string {
  return `Write a short, plain-language coach note for a learner who just finished a run on "${input.topicTitle}".
Score: ${input.score.toFixed(1)} / ${input.maxScore.toFixed(1)}

Evidence:
${JSON.stringify(input.items, null, 2)}

Return exactly these keys:
{
  "clicked": "1-2 sentences on what seemed solid",
  "shaky": "1-2 sentences on where understanding wobbled, without shaming",
  "next_focus": "1-2 sentences on the most useful next step",
  "search_queries": ["up to 3 web search queries for resources"]
}
Do not include percentages, Elo numbers, or a list of every concept. Be specific but concise.`;
}

export type ResourceConcept = { id: string; name: string; description: string };

export function resourcePrompt(input: {
  topicTitle: string;
  concepts: ResourceConcept[];
  queries: string[];
}): string {
  return `Suggest 1-2 genuinely useful learning resources per concept for "${input.topicTitle}".

Concepts:
${JSON.stringify(input.concepts, null, 2)}

Search hints: ${JSON.stringify(input.queries)}

Prefer canonical documentation, reputable engineering blogs, and official language docs. Use real URLs only; do not invent URLs.
Return {"resources":[{"title":"...","url":"https://...","snippet":"one sentence","concept_name":"exact concept name"}]}`;
}
