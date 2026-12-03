"use client";

import { useEffect } from "react";
import { recordClientDebug } from "@/lib/debug/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    recordClientDebug({
      kind: "client",
      label: "React error boundary",
      ok: false,
      error: error.message || "Unknown render error.",
      response: { digest: error.digest, stack: error.stack },
    });
  }, [error]);

  return (
    <div className="mx-auto max-w-lg py-16">
      <Card>
        <CardHeader>
          <CardTitle>Something went sideways</CardTitle>
          <CardDescription>
            Your saved work is safe. {error.message || "An unexpected error occurred."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={reset}>Try again</Button>
        </CardContent>
      </Card>
    </div>
  );
}
