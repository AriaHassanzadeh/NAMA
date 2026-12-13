import type { Metadata } from "next";
import { GoalDiscovery } from "@/components/entry/goal-discovery";

export const metadata: Metadata = { title: "هدف بررسی | NAMA Analyze" };

export default function GoalPage() {
  return <GoalDiscovery />;
}
