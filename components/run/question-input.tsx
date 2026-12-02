"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { CodeEditor } from "@/components/code-editor";
import { Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { ActiveRunItem } from "@/lib/runs/serialize";
import { cn } from "@/lib/utils";

type Answer = Record<string, unknown>;

function optionsOf(payload: Record<string, unknown>): Array<{ id: string; label: string }> {
  if (!Array.isArray(payload.options)) return [];
  return payload.options
    .map((option) => {
      if (!option || typeof option !== "object") return null;
      const record = option as Record<string, unknown>;
      if (typeof record.id !== "string" || typeof record.label !== "string") return null;
      return { id: record.id, label: record.label };
    })
    .filter((option): option is { id: string; label: string } => option !== null);
}

function itemsOf(payload: Record<string, unknown>): string[] {
  return Array.isArray(payload.items)
    ? payload.items.filter((item): item is string => typeof item === "string")
    : [];
}

function constraintsOf(payload: Record<string, unknown>): string[] {
  return Array.isArray(payload.constraints)
    ? payload.constraints.filter((item): item is string => typeof item === "string")
    : [];
}

export function QuestionInput({
  item,
  answer,
  onChange,
  disabled,
}: {
  item: ActiveRunItem;
  answer: Answer;
  onChange: (next: Answer) => void;
  disabled?: boolean;
}) {
  switch (item.kind) {
    case "mcq": {
      const options = optionsOf(item.payload);
      return (
        <div className="space-y-2">
          {options.map((option) => {
            const selected = answer.option_id === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                onClick={() => onChange({ option_id: option.id })}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition",
                  selected
                    ? "border-accent bg-accent/10 text-foreground"
                    : "border-line bg-background/40 hover:border-accent/50",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px]",
                    selected ? "border-accent bg-accent text-slate-950" : "border-line text-muted",
                  )}
                >
                  {option.id}
                </span>
                <span className="leading-6">{option.label}</span>
              </button>
            );
          })}
        </div>
      );
    }
    case "multi": {
      const options = optionsOf(item.payload);
      const selected = Array.isArray(answer.option_ids) ? (answer.option_ids as string[]) : [];
      return (
        <div className="space-y-2">
          {options.map((option) => {
            const checked = selected.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    option_ids: checked
                      ? selected.filter((id) => id !== option.id)
                      : [...selected, option.id],
                  })
                }
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition",
                  checked
                    ? "border-accent bg-accent/10 text-foreground"
                    : "border-line bg-background/40 hover:border-accent/50",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border text-[10px]",
                    checked ? "border-accent bg-accent text-slate-950" : "border-line text-muted",
                  )}
                >
                  {checked ? "✓" : ""}
                </span>
                <span className="leading-6">{option.label}</span>
              </button>
            );
          })}
          <p className="text-[11px] text-muted">Select every correct option. All-or-nothing for scheduling.</p>
        </div>
      );
    }
    case "numeric":
      return (
        <div className="max-w-sm space-y-1.5">
          <Input
            type="text"
            inputMode="decimal"
            disabled={disabled}
            placeholder="Your numeric answer"
            value={typeof answer.value === "string" || typeof answer.value === "number" ? String(answer.value) : ""}
            onChange={(event) => onChange({ value: event.target.value })}
          />
          <p className="text-[11px] text-muted">Enter the number only; tolerance is defined by the item.</p>
        </div>
      );
    case "short":
      return (
        <div className="max-w-xl space-y-1.5">
          <Input
            type="text"
            disabled={disabled}
            placeholder="Short answer"
            value={typeof answer.text === "string" ? answer.text : ""}
            onChange={(event) => onChange({ text: event.target.value })}
          />
          <p className="text-[11px] text-muted">Use the precise term; case and extra whitespace are normalized.</p>
        </div>
      );
    case "ordering": {
      const order = Array.isArray(answer.order)
        ? (answer.order as string[])
        : itemsOf(item.payload);
      const move = (index: number, direction: -1 | 1) => {
        const next = [...order];
        const target = index + direction;
        if (target < 0 || target >= next.length) return;
        [next[index], next[target]] = [next[target], next[index]];
        onChange({ order: next });
      };
      return (
        <div className="space-y-2">
          {order.map((entry, index) => (
            <div
              key={`${entry}-${index}`}
              className="flex items-center gap-2 rounded-xl border border-line bg-background/40 px-3 py-2 text-sm"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line text-[10px] text-muted">
                {index + 1}
              </span>
              <span className="flex-1">{entry}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Move up"
                disabled={disabled || index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Move down"
                disabled={disabled || index === order.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      );
    }
    case "conceptual":
      return (
        <div className="space-y-1.5">
          <Textarea
            rows={7}
            disabled={disabled}
            placeholder="Explain your reasoning. A rubric will review it after submission."
            value={typeof answer.text === "string" ? answer.text : ""}
            onChange={(event) => onChange({ text: event.target.value })}
          />
          <p className="text-[11px] text-muted">
            Reviewed against a rubric by AI; not executed or tested.
          </p>
        </div>
      );
    case "coding": {
      const constraints = constraintsOf(item.payload);
      return (
        <div className="space-y-3">
          {constraints.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
              {constraints.map((constraint) => (
                <li key={constraint}>{constraint}</li>
              ))}
            </ul>
          ) : null}
          <CodeEditor
            value={typeof answer.text === "string" ? answer.text : ""}
            language={item.language}
            readOnly={disabled}
            onChange={(value) => onChange({ text: value })}
          />
          <p className="text-[11px] text-muted">
            AI-reviewed against a reference solution and rubric. Nothing is compiled or executed.
          </p>
        </div>
      );
    }
    default:
      return <p className="text-sm text-muted">Unsupported item format.</p>;
  }
}

export function isClientAnswered(item: ActiveRunItem, answer: Answer | null): boolean {
  if (!answer) return false;
  switch (item.kind) {
    case "mcq":
      return typeof answer.option_id === "string" && answer.option_id.length > 0;
    case "multi":
      return Array.isArray(answer.option_ids) && answer.option_ids.length > 0;
    case "numeric":
      return answer.value !== undefined && String(answer.value).trim().length > 0;
    case "short":
    case "conceptual":
    case "coding":
      return typeof answer.text === "string" && answer.text.trim().length > 0;
    case "ordering":
      return Array.isArray(answer.order) && answer.order.length > 0;
    default:
      return false;
  }
}

export function initialAnswer(item: ActiveRunItem): Answer {
  if (item.answer) return item.answer;
  switch (item.kind) {
    case "mcq":
      return { option_id: "" };
    case "multi":
      return { option_ids: [] };
    case "numeric":
      return { value: "" };
    case "short":
      return { text: "" };
    case "conceptual":
      return { text: "" };
    case "coding":
      return { text: typeof item.payload.starter === "string" ? item.payload.starter : "" };
    case "ordering":
      return { order: itemsOf(item.payload) };
    default:
      return {};
  }
}
