import type { Metadata } from "next";
import { WorkspaceHome } from "@/components/workspace/workspace-home";
export const metadata: Metadata = { title: "خانه | NAMA Analyze" };
export default function HomePage() { return <WorkspaceHome />; }
