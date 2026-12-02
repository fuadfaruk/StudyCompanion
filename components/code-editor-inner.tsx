"use client";

import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { useTheme } from "next-themes";

export default function CodeEditorInner({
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
  const { theme } = useTheme();
  const extensions =
    language === "python"
      ? [python()]
      : language === "ts"
        ? [javascript({ typescript: true })]
        : [javascript({ jsx: true })];
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <CodeMirror
        value={value}
        height="280px"
        theme={theme === "light" ? "light" : oneDark}
        extensions={extensions}
        editable={!readOnly}
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          highlightActiveLine: !readOnly,
          autocompletion: true,
        }}
        onChange={(next) => onChange?.(next)}
      />
    </div>
  );
}
