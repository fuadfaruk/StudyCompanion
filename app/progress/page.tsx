import { getProgressData } from "@/lib/services/progress";
import { ProgressClient } from "./progress-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Progress" };

export default function ProgressPage() {
  const data = getProgressData();
  return <ProgressClient data={data} />;
}
