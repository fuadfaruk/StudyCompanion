"use client";

import { useState } from "react";
import { Bookmark, BookmarkCheck, ExternalLink, Star } from "lucide-react";
import { apiFetch } from "@/lib/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Resource = {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  source: string;
  saved: boolean;
  rating: number | null;
  conceptName: string;
};

export function ResourceList({ initial }: { initial: Resource[] }) {
  const [resources, setResources] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  async function update(id: string, body: Record<string, unknown>) {
    const previous = resources;
    setResources((current) =>
      current.map((resource) =>
        resource.id === id
          ? {
              ...resource,
              ...(typeof body.saved === "boolean" ? { saved: body.saved } : {}),
              ...(typeof body.rating === "number" ? { rating: body.rating } : {}),
            }
          : resource,
      ),
    );
    try {
      await apiFetch("/api/resources", { method: "PATCH", body: JSON.stringify({ id, ...body }) });
    } catch (caught) {
      setResources(previous);
      setError(caught instanceof Error ? caught.message : "Could not update resource.");
    }
  }

  if (resources.length === 0) {
    return (
      <p className="text-sm text-muted">
        No resources yet. They appear after a graded run on weak concepts, and are cached for 14
        days.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {resources.map((resource) => (
        <div key={resource.id} className="rounded-xl border border-line bg-background/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={resource.url}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-medium hover:text-accent"
            >
              {resource.title} <ExternalLink className="inline h-3 w-3" />
            </a>
            <Badge tone={resource.source === "web" ? "accent" : "warning"}>
              {resource.source === "web" ? resource.domain : "AI-suggested, unverified"}
            </Badge>
            <Badge>{resource.conceptName}</Badge>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted">{resource.snippet}</p>
          <div className="mt-2 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void update(resource.id, { saved: !resource.saved })}
            >
              {resource.saved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
              {resource.saved ? "Saved" : "Save"}
            </Button>
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Rate ${value} stars`}
                  onClick={() => void update(resource.id, { rating: value })}
                  className={cn(
                    "grid h-7 w-7 place-items-center rounded text-muted transition hover:text-warning",
                    (resource.rating ?? 0) >= value ? "text-warning" : "",
                  )}
                >
                  <Star className="h-3.5 w-3.5" fill={(resource.rating ?? 0) >= value ? "currentColor" : "none"} />
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
