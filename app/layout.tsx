import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { PreferencesProvider } from "@/components/preferences-provider";
import { AppHeader } from "@/components/app-header";
import { DebugInspector } from "@/components/debug-inspector";

export const metadata: Metadata = {
  title: {
    default: "StudyCompanion",
    template: "%s · StudyCompanion",
  },
  description: "A local, AI-guided practice loop for software-engineering concepts.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full">
      <body className="flex min-h-screen flex-col">
        <ThemeProvider>
          <PreferencesProvider>
            <AppHeader />
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
            <footer className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-6 text-[11px] text-muted">
              <span>Local-first. Keys stay on this machine.</span>
              <Link href="/settings" className="hover:text-foreground">
                Export, import, or reset data
              </Link>
            </footer>
            <DebugInspector />
          </PreferencesProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
