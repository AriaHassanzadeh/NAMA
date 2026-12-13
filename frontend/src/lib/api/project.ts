import { z } from "zod";
import { customerDraftValues, goalSchema, isValidCustomer, isValidIdea } from "@/components/entry/draft-validation";
import { getEntryState, updateEntryState } from "@/components/entry/entry-store";

const workspaceSchema = z.object({ id: z.string().uuid(), name: z.string(), created_at: z.string(), updated_at: z.string() });
const inputSchema = z.object({
  idea: z.string(), customer_description: z.string(), audience: z.enum(["", "consumer", "business", "both"]),
  market: z.string(), budget_band: z.string(), goal: z.enum(["market", "competitors", "opportunity"]), goal_note: z.string(),
});
const briefSchema = inputSchema.extend({
  id: z.string().uuid(), workspace: z.string().uuid(), completed_at: z.string().nullable(), created_at: z.string(), updated_at: z.string(),
}).extend({ goal: z.enum(["", "market", "competitors", "opportunity"]) });
const onboardingSchema = z.object({ workspace: workspaceSchema, brief: briefSchema });
export type Workspace = z.infer<typeof workspaceSchema>;
export type ProjectBrief = z.infer<typeof briefSchema>;
export type BriefInput = z.infer<typeof inputSchema>;
export type OnboardingResult = z.infer<typeof onboardingSchema>;

export class ProjectError extends Error {
  constructor(public status: number) { super("Project request failed."); }
}

async function request(path: string, method = "GET", payload?: object, signal?: AbortSignal) {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const csrf = await fetch("/api/v1/auth/csrf/", { credentials: "same-origin", cache: "no-store" });
    if (!csrf.ok) throw new ProjectError(csrf.status);
    const token = z.object({ csrfToken: z.string() }).parse(await csrf.json()).csrfToken;
    headers["X-CSRFToken"] = token;
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(`/api/v1/${path}`, { method, headers, credentials: "same-origin", cache: "no-store", signal, ...(payload ? { body: JSON.stringify(payload) } : {}) });
  if (!response.ok) throw new ProjectError(response.status);
  return response.status === 204 ? null : response.json();
}

export async function getWorkspaces(signal?: AbortSignal): Promise<Workspace[]> {
  const data = await request("workspaces/", "GET", undefined, signal);
  return z.union([z.array(workspaceSchema), z.object({ results: z.array(workspaceSchema) }).transform((value) => value.results)]).parse(data);
}
export async function getBrief(id: string, signal?: AbortSignal) {
  return briefSchema.parse(await request(`workspaces/${z.string().uuid().parse(id)}/brief/`, "GET", undefined, signal));
}
export async function saveWorkspaceName(id: string, name: string) {
  const value = z.string().trim().min(1).max(160).parse(name);
  return workspaceSchema.parse(await request(`workspaces/${z.string().uuid().parse(id)}/`, "PATCH", { name: value }));
}

export function draftToBrief(draft: Record<string, unknown>): BriefInput | null {
  if (draft.completed !== true || !isValidIdea(draft.idea) || !isValidCustomer(draft)) return null;
  const goal = goalSchema.safeParse({ goal: draft.goal, goalNote: typeof draft.goalNote === "string" ? draft.goalNote : "" });
  if (!goal.success || !goal.data.goal) return null;
  const customer = customerDraftValues(draft);
  return inputSchema.parse({
    idea: String(draft.idea).trim(), customer_description: customer.customer.trim(), audience: customer.audience,
    market: customer.market.trim(), budget_band: customer.budget, goal: goal.data.goal, goal_note: goal.data.goalNote,
  });
}

type OwnerSelection = { draft_id?: string; selected_id?: string; synced_id?: string; synced_fingerprint?: string };
const ownerSelectionsSchema = z.record(z.string(), z.object({
  draft_id: z.string().uuid().optional(), selected_id: z.string().uuid().optional(), synced_id: z.string().uuid().optional(),
  synced_fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}));
function selections(draft: Record<string, unknown>) {
  const parsed = ownerSelectionsSchema.safeParse(draft.projectAccounts);
  return parsed.success ? parsed.data : {};
}
export function ownerSelection(draft: Record<string, unknown>, userId: number): OwnerSelection {
  return selections(draft)[String(userId)] ?? {};
}
export function setOwnerSelection(userId: number, patch: OwnerSelection) {
  const current = getEntryState();
  const all = selections(current);
  updateEntryState({ projectAccounts: { ...all, [String(userId)]: { ...all[String(userId)], ...patch } } });
}

export async function completeDraft(userId: number, draftRecord: Record<string, unknown>): Promise<OnboardingResult> {
  const brief = draftToBrief(draftRecord);
  if (!brief) throw new ProjectError(400);
  const current = getEntryState();
  if ([draftRecord, current].some((value) => typeof value.projectDraftOwnerId === "number" && value.projectDraftOwnerId !== userId)) {
    throw new ProjectError(403);
  }
  const selection = ownerSelection(current, userId);
  const draftId = selection.draft_id ?? crypto.randomUUID();
  // Claim the local draft before any await. A session refresh must not upload it as another account.
  updateEntryState({ projectDraftOwnerId: userId });
  // Persist the key before awaiting: Strict Mode/retry always reuses this UUID.
  setOwnerSelection(userId, { draft_id: draftId });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(brief)));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (getEntryState().projectDraftOwnerId !== userId) throw new ProjectError(403);
  if (selection.synced_id === draftId && selection.synced_fingerprint === fingerprint) {
    // A successful snapshot is read-only on reload; newer server edits remain authoritative.
    const [workspace, savedBrief] = await Promise.all([
      request(`workspaces/${draftId}/`).then((value) => workspaceSchema.parse(value)),
      getBrief(draftId),
    ]);
    return { workspace, brief: savedBrief };
  }
  const localName = typeof draftRecord.workspaceName === "string" ? draftRecord.workspaceName.trim().slice(0, 160) : "";
  const result = onboardingSchema.parse(await request("workspaces/onboarding/", "POST", { expected_user_id: userId, draft_id: draftId, name: localName || "پروژهٔ من", brief }));
  if (getEntryState().projectDraftOwnerId === userId && ownerSelection(getEntryState(), userId).draft_id === draftId) {
    setOwnerSelection(userId, { draft_id: result.workspace.id, selected_id: result.workspace.id, synced_id: result.workspace.id, synced_fingerprint: fingerprint });
  }
  return result;
}

export function projectErrorMessage(error: unknown) {
  if (error instanceof ProjectError && error.status === 403) return "برای ذخیرهٔ پروژه دوباره وارد حساب شو.";
  if (error instanceof ProjectError && error.status === 404) return "این فضای کاری در حساب فعلی در دسترس نیست.";
  return "پروژه ذخیره نشد. اتصال را بررسی کن و دوباره تلاش کن.";
}
