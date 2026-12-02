"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Textarea } from "@/components/ui/input";

const CodeEditorInner = dynamic(() => import("./code-editor-inner"), {
  ssr: false,
  loading: () => (
    <div className="grid h-[282px] place-items-center rounded-xl border border-line bg-panel-strong/50 text-xs text-muted">
      Loading editor…
    </div>
  ),
});

export function CodeEditor({
  value,
  onChange,
  language,
  readOnly = false,
}: {
  value: string;
  onChange?: (value: string) => void;
  language: string | null;
  readOnly?: boolean;
}) {
  const [plain, setPlain] = useState(false);
  return (
    <div className="space-y-1">
      <div className="flex justify-end">
        <button
          type="button"
          className="text-[10px] text-muted underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => setPlain((current) => !current)}
        >
          {plain ? "Use syntax editor" : "Use plain text editor"}
        </button>
      </div>
      {plain ? (
        <Textarea
          rows={12}
          readOnly={readOnly}
          spellCheck={false}
          className="min-h-[282px] font-mono text-xs"
          value={value}
          onChange={(event) => onChange?.(event.target.value)}
        />
      ) : (
        <CodeEditorInner value={value} onChange={onChange} language={language} readOnly={readOnly} />
      )}
    </div>
  );
}
