import { eq } from "drizzle-orm";
import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { settings } from "@/lib/db/schema";
import { resourceListSchema } from "../schemas";
import { runTaskJson } from "../provider";
import { assertBudget, estimateCostCents } from "../cost";
import { JSON_ONLY_SYSTEM, resourcePrompt, type ResourceConcept } from "./prompts";

export type ResourceSuggestion = {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  concept_name: string;
  source: "web" | "curated";
};

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function searchTavily(query: string, apiKey: string): Promise<ResourceSuggestion[]> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: "basic",
      max_results: 3,
      include_answer: false,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Tavily search failed (${response.status})`);
  const payload = (await response.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return (payload.results ?? [])
    .filter((item) => item.url && item.title)
    .map((item) => ({
      title: item.title ?? "",
      url: item.url ?? "",
      snippet: (item.content ?? "").slice(0, 260),
      domain: domainOf(item.url ?? ""),
      concept_name: query,
      source: "web" as const,
    }));
}

async function searchBrave(query: string, apiKey: string): Promise<ResourceSuggestion[]> {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "3");
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Brave search failed (${response.status})`);
  const payload = (await response.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  return (payload.web?.results ?? [])
    .filter((item) => item.url && item.title)
    .map((item) => ({
      title: item.title ?? "",
      url: item.url ?? "",
      snippet: (item.description ?? "").slice(0, 260),
      domain: domainOf(item.url ?? ""),
      concept_name: query,
      source: "web" as const,
    }));
}

export async function resolveResourceSuggestions(input: {
  topicTitle: string;
  concepts: ResourceConcept[];
  queries: string[];
}): Promise<ResourceSuggestion[]> {
  const db = getDb();
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  const provider = row?.search_provider ?? "none";
  if (provider !== "none" && row?.search_api_key_ciphertext && row.search_key_iv && row.search_key_tag) {
    try {
      const key = decryptSecret({
        ciphertext: row.search_api_key_ciphertext,
        iv: row.search_key_iv,
        tag: row.search_key_tag,
      });
      const suggestions: ResourceSuggestion[] = [];
      for (const concept of input.concepts.slice(0, 4)) {
        const query = `${input.topicTitle} ${concept.name}`;
        const results =
          provider === "brave" ? await searchBrave(query, key) : await searchTavily(query, key);
        suggestions.push(
          ...results.map((result) => ({ ...result, concept_name: concept.name })),
        );
      }
      if (suggestions.length > 0) return suggestions.slice(0, 8);
    } catch {
      void 0;
    }
  }

  assertBudget(estimateCostCents(1800, 800), "Resource suggestions");
  const result = await runTaskJson(
    "resource",
    {
      system: JSON_ONLY_SYSTEM,
      prompt: resourcePrompt(input),
      temperature: 0.4,
      maxTokens: 1800,
    },
    resourceListSchema,
    "resource suggestions",
  );
  return result.resources.map((item) => ({
    title: item.title,
    url: item.url,
    snippet: item.snippet,
    domain: domainOf(item.url),
    concept_name: item.concept_name,
    source: "curated" as const,
  }));
}
