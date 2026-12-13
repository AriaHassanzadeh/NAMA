"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, LoaderCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { updateEntryState, useEntryReady, useEntryState } from "@/components/entry/entry-store";
import type { SessionUser } from "@/lib/api/auth";
import { completeDraft, draftToBrief, getBrief, getWorkspaces, ownerSelection, ProjectError, projectErrorMessage, saveWorkspaceName, setOwnerSelection, type BriefInput, type ProjectBrief, type Workspace } from "@/lib/api/project";
import "./project-panel.css";

type Step = "idea" | "customer" | "goal";
type Context = {
  user: SessionUser | null; workspaceId: string | null; name: string; brief: BriefInput | ProjectBrief | null;
  status: "demo" | "local" | "saving" | "saved" | "error"; pending: boolean; error: unknown;
  workspaces: Workspace[]; retry: () => void; selectWorkspace: (id: string) => void;
  rename: (name: string) => Promise<void>; editStep: (step: Step) => Promise<void>;
};
const ProjectContext = createContext<Context | null>(null);

export function ProjectProvider({ user, children }: { user: SessionUser | null; children: ReactNode }) {
  const draft = useEntryState();
  const ready = useEntryReady();
  const client = useQueryClient();
  const router = useRouter();
  const attempted = useRef("");
  const userId = user?.id;
  const allowedLocal = typeof draft.projectDraftOwnerId !== "number" || draft.projectDraftOwnerId === userId;
  const localSnapshot = allowedLocal ? draftToBrief(draft) : null;
  const localSignature = localSnapshot ? JSON.stringify(localSnapshot) : "";
  const localBrief = useMemo<BriefInput | null>(() => localSignature ? JSON.parse(localSignature) : null, [localSignature]);
  const list = useQuery({ queryKey: ["workspaces", userId], queryFn: ({ signal }) => getWorkspaces(signal), enabled: ready && Boolean(userId) });
  const sync = useMutation({
    mutationFn: ({ ownerId, snapshot }: { ownerId: number; snapshot: Record<string, unknown> }) => completeDraft(ownerId, snapshot),
    onSuccess: async (result, variables) => {
      await client.cancelQueries({ queryKey: ["workspaces", variables.ownerId], exact: true });
      client.setQueryData<Workspace[]>(["workspaces", variables.ownerId], (old = []) => [result.workspace, ...old.filter((item) => item.id !== result.workspace.id)]);
      client.setQueryData(["project-brief", variables.ownerId, result.workspace.id], result.brief);
      void client.invalidateQueries({ queryKey: ["workspaces", variables.ownerId], exact: true });
    },
    onError: (error) => {
      if (error instanceof ProjectError && error.status === 403) void client.invalidateQueries({ queryKey: ["session"], exact: true });
    },
  });
  const { mutate: syncDraft } = sync;
  useEffect(() => {
    if (!ready || !userId || !localBrief) return;
    const signature = `${userId}:${localSignature}`;
    if (attempted.current === signature) return;
    attempted.current = signature;
    syncDraft({ ownerId: userId, snapshot: draft });
  }, [ready, userId, localBrief, localSignature, draft, syncDraft]);

  const records = list.data ?? [];
  const selected = userId ? ownerSelection(draft, userId).selected_id : undefined;
  const workspace = records.find((item) => item.id === selected) ?? records[0] ?? null;
  const workspaceId = userId ? workspace?.id ?? null : null;
  const server = useQuery({ queryKey: ["project-brief", userId, workspaceId], queryFn: ({ signal }) => getBrief(workspaceId!, signal), enabled: Boolean(userId && workspaceId) });
  const syncCurrent = sync.variables?.ownerId === userId;
  const pending = Boolean(userId && (list.isPending || (syncCurrent && sync.isPending) || (workspaceId && server.isPending)));
  const error = userId ? (syncCurrent && sync.isError ? sync.error : list.error ?? server.error) : null;
  const brief = userId && workspaceId ? server.data ?? null : localBrief;
  const name = (workspace?.name ?? (typeof draft.workspaceName === "string" && allowedLocal ? draft.workspaceName : "")) || (localBrief ? "پروژهٔ من" : "نمونهٔ Analyze");
  const status: Context["status"] = pending ? "saving" : error ? "error" : workspaceId && server.data ? "saved" : localBrief ? "local" : "demo";

  function retry() {
    if (userId && localBrief) syncDraft({ ownerId: userId, snapshot: draft });
    else { void list.refetch(); if (workspaceId) void server.refetch(); }
  }
  function selectWorkspace(id: string) {
    if (userId && records.some((item) => item.id === id)) setOwnerSelection(userId, { selected_id: id });
  }
  async function rename(value: string) {
    const cleaned = value.trim();
    if (!cleaned || cleaned.length > 160) throw new Error("Name must contain 1–160 characters.");
    if (!userId) { updateEntryState({ workspaceName: cleaned }); return; }
    if (!workspaceId) throw new Error("Choose a saved workspace before renaming it.");
    const result = await saveWorkspaceName(workspaceId, cleaned);
    client.setQueryData<Workspace[]>(["workspaces", userId], (old = []) => old.map((item) => item.id === result.id ? result : item));
  }
  async function editStep(step: Step) {
    if (userId && workspaceId) {
      const current = server.data ?? await getBrief(workspaceId);
      setOwnerSelection(userId, { draft_id: workspaceId, selected_id: workspaceId });
      updateEntryState({ idea: current.idea, customer: current.customer_description, audience: current.audience, market: current.market,
        budget: current.budget_band, goal: current.goal, goalNote: current.goal_note, completed: false,
        ideaSaved: false, customerSaved: false, goalSaved: false, projectDraftOwnerId: userId });
    } else if (userId) {
      // An explicit edit starts this browser draft in the current account.
      updateEntryState({ projectDraftOwnerId: userId, completed: false });
    }
    router.push(`/start/${step}`);
  }
  return <ProjectContext.Provider value={{ user, workspaceId, name, brief, status, pending, error, workspaces: records, retry, selectWorkspace, rename, editStep }}>{children}</ProjectContext.Provider>;
}

export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error("useProject requires ProjectProvider.");
  return value;
}

export function ProjectPanel() {
  const project = useProject();
  const [name, setName] = useState("");
  const [nameChanged, setNameChanged] = useState(false);
  const rename = useMutation({ mutationFn: () => project.rename(name), onSuccess: () => setNameChanged(false) });
  const edit = useMutation({ mutationFn: (step: Step) => project.editStep(step) });
  const audienceLabels = { consumer: "خریدار نهایی", business: "کسب‌وکارها", both: "هر دو گروه", "": "مشخص نشده" };
  const goalLabels = { market: "شناخت بازار", competitors: "مقایسه رقبا", opportunity: "پیدا کردن فرصت", "": "مشخص نشده" };
  return <div className="project-panel">
    <h2 id="project-title">پروفایل پروژه</h2>
    <p className="project-description">پاسخ‌ها و نام فضای کاری‌ات را اینجا مرور کن.</p>
    {project.user && project.workspaces.length > 0 && <div className="project-field"><label htmlFor="project-workspace">فضای کاری</label><select id="project-workspace" value={project.workspaceId ?? ""} disabled={project.pending} onChange={(event) => { project.selectWorkspace(event.target.value); setNameChanged(false); rename.reset(); }}>{project.workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
    <form onSubmit={(event) => { event.preventDefault(); if (!rename.isPending) rename.mutate(); }} className="project-name-form">
      <label htmlFor="project-name">نام فضای کاری</label>
      <div><input id="project-name" maxLength={160} value={nameChanged ? name : project.name} onChange={(event) => { setName(event.target.value); setNameChanged(true); rename.reset(); }} required /><button type="submit" disabled={rename.isPending || project.pending || !nameChanged || Boolean(project.user && !project.workspaceId)}>{rename.isPending ? "در حال ذخیره…" : "ذخیرهٔ نام"}</button></div>
      {rename.isSuccess && <p className="project-success" role="status">نام ذخیره شد.</p>}
      {rename.isError && <p className="project-error" role="alert">نام ذخیره نشد؛ نام را بررسی کن و دوباره تلاش کن.</p>}
    </form>
    <p className={`project-state project-state--${project.status}`} role="status">{project.pending ? <><LoaderCircle aria-hidden="true" /> در حال دریافت و ذخیرهٔ پروژه…</> : project.status === "saved" ? <><Check aria-hidden="true" /> در حساب تو ذخیره شده است.</> : project.status === "local" ? "این پیش‌نویس فعلاً در همین مرورگر است." : project.status === "error" ? "دریافت یا ذخیرهٔ پروژه کامل نشد." : "در حال مرور نمونه هستی؛ پروژه‌ای تکمیل نشده است."}</p>
    {Boolean(project.error) && <div className="project-error" role="alert"><p>{projectErrorMessage(project.error)}</p><button type="button" onClick={project.retry}><RotateCcw aria-hidden="true" /> تلاش دوباره</button></div>}
    {project.brief ? <dl className="project-brief">
      <div><dt>ایده</dt><dd>{project.brief.idea}</dd></div>
      <div><dt>مشتری</dt><dd>{audienceLabels[project.brief.audience]}{project.brief.customer_description ? ` · ${project.brief.customer_description}` : ""}</dd></div>
      <div><dt>بازار اولیه</dt><dd>{project.brief.market || "مشخص نشده"}</dd></div>
      <div><dt>بودجهٔ آزمایش</dt><dd>{project.brief.budget_band || "مشخص نشده"}</dd></div>
      <div><dt>هدف</dt><dd>{goalLabels[project.brief.goal]}</dd></div>
      {project.brief.goal_note && <div><dt>توضیح هدف</dt><dd>{project.brief.goal_note}</dd></div>}
    </dl> : !project.pending && <p className="project-description">از سه سؤال شروع کن تا پاسخ‌ها در پروفایل پروژه قرار بگیرند.</p>}
    <div className="project-edit-links">{([['idea','ویرایش ایده'],['customer','ویرایش مشتری'],['goal','ویرایش هدف']] as const).map(([step,label]) => <button key={step} type="button" disabled={edit.isPending || project.pending} onClick={() => edit.mutate(step)}>{label}<ArrowLeft aria-hidden="true" /></button>)}</div>
    {edit.isError && <p className="project-error" role="alert">پاسخ‌های این پروژه دریافت نشد؛ دوباره تلاش کن.</p>}
    {!project.user && <Link className="project-login" href="/auth/login?next=/workspace/home">ورود برای ذخیره در حساب <ArrowLeft aria-hidden="true" /></Link>}
  </div>;
}
