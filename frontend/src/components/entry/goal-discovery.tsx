"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ChartNoAxesCombined, Check, CornerDownLeft, Plus, Sparkles, Target } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, type KeyboardEvent } from "react";
import { useController, useForm } from "react-hook-form";
import { z } from "zod";
import { DiscoveryHeader } from "./discovery-header";
import { goalSchema, goalValues, isValidCustomer, isValidIdea, MAX_ANSWER_LENGTH } from "./draft-validation";
import { updateEntryState, useEntryPersistence, useEntryReady, useEntryState } from "./entry-store";
import "./idea-discovery.css";

type GoalForm = z.infer<typeof goalSchema>;
const goals = [
  { value: "market", label: "شناخت بازار", icon: ChartNoAxesCombined },
  { value: "competitors", label: "مقایسه رقبا", icon: Target },
  { value: "opportunity", label: "پیدا کردن فرصت", icon: Sparkles },
] as const;
const sample = "می‌خواهم بدانم چه پیشنهادی نسبت به رقبا متمایز است و از کجا شروع کنم.";
const persianNumber = new Intl.NumberFormat("fa-IR", { useGrouping: false });

export function GoalDiscovery() {
  const router = useRouter();
  const draft = useEntryState();
  const ready = useEntryReady();
  const persistent = useEntryPersistence();
  const theme = draft.theme === "light" ? "light" : "dark";
  const ideaValid = isValidIdea(draft.idea);
  const customerValid = isValidCustomer(draft);
  const goal: GoalForm["goal"] = goalValues.find((value) => value === draft.goal) ?? "";
  const goalNote = typeof draft.goalNote === "string" ? draft.goalNote.slice(0, MAX_ANSWER_LENGTH) : "";
  const values = useMemo<GoalForm>(() => ({ goal, goalNote }), [goal, goalNote]);
  const { control, register, handleSubmit, setValue, setFocus, clearErrors, formState: { errors } } = useForm<GoalForm>({
    resolver: zodResolver(goalSchema), values, resetOptions: { keepErrors: true },
  });
  const { field: goalField } = useController({ control, name: "goal" });
  const saved = draft.goalSaved === true && goalSchema.safeParse(values).success;

  useEffect(() => {
    if (!ready) return;
    if (!ideaValid) router.replace("/start/idea");
    else if (!customerValid) router.replace("/start/customer");
  }, [ready, ideaValid, customerValid, router]);

  function edit(patch: Partial<GoalForm>) {
    updateEntryState({ ...patch, goalSaved: false, completed: false });
    clearErrors();
  }
  function chooseGoal(value: GoalForm["goal"]) {
    const next = goal === value ? "" : value;
    goalField.onChange(next);
    edit({ goal: next });
  }
  function useExample() {
    setValue("goalNote", sample, { shouldDirty: true });
    edit({ goalNote: sample });
    setFocus("goalNote");
  }
  function saveGoal(data: GoalForm) {
    updateEntryState({ ...data, goalSaved: true, completed: true });
    router.push("/workspace/home");
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  if (!ready || !ideaValid || !customerValid) return <main className="entry-discovery" data-theme={theme}><div className="entry-route-loading" role="status">در حال بازیابی پیش‌نویس…</div></main>;

  return <main className="entry-discovery" data-theme={theme} aria-labelledby="entryTitle">
    <DiscoveryHeader step="goal" />
    <form className="entry-step-form" id="goal-form" noValidate onSubmit={handleSubmit(saveGoal)} aria-label="انتخاب و ثبت هدف بررسی">
      <section className="entry-question" aria-labelledby="entryTitle">
        <Image className="entry-mini-mark" src="/mark.svg" alt="" width={43} height={43} />
        <p className="entry-eyebrow">کمی بیشتر، کمی روشن‌تر</p>
        <h1 id="entryTitle">از این بررسی چه می‌خواهی؟</h1>
        <p className="entry-description">مهم‌ترین تصمیم پیش رویت را مشخص کن تا مسیر بررسی روشن‌تر شود.</p>
        <div className="entry-choices" role="group" aria-label="هدف بررسی، الزامی" aria-describedby={`entry-goal-help${errors.goal ? " entryError" : ""}`}>
          {goals.map(({ value, label, icon: Icon }, index) => <button type="button" key={value} data-goal={value} ref={index === 0 ? goalField.ref : undefined} onBlur={goalField.onBlur}
            className={`entry-choice${goal === value ? " selected" : ""}`} aria-pressed={goal === value} onClick={() => chooseGoal(value)}>
            <Icon aria-hidden="true" /><strong>{label}</strong><span className="entry-choice-check"><Check aria-hidden="true" /></span>
          </button>)}
        </div>
        <p id="entry-goal-help" className="entry-audience-help">یکی از هدف‌ها را انتخاب کن؛ توضیح بیشتر اختیاری است.</p>
        {errors.goal && <p className="entry-error" id="entryError" role="alert">{errors.goal.message}</p>}
      </section>

      <footer className="entry-footer">
        <div className="entry-composer">
          <label className="sr-only" htmlFor="entryAnswer">توضیح هدف <span>اختیاری</span></label>
          <textarea id="entryAnswer" rows={2} maxLength={MAX_ANSWER_LENGTH} dir="rtl" placeholder="اگر سؤال مشخصی داری، اینجا بنویس؛ مثلاً چه چیزی من را از رقبا متفاوت می‌کند؟"
            aria-invalid={Boolean(errors.goalNote)} aria-describedby={`entry-input-help entry-character-count${errors.goalNote ? " entryNoteError" : ""}`}
            {...register("goalNote", { onChange: (event) => edit({ goalNote: event.target.value }) })} onKeyDown={onKeyDown} />
          <div className="entry-composer-actions">
            <div className="entry-composer-tools">
              <button type="button" className="entry-example-shortcut" aria-label="استفاده از یک نمونهٔ توضیح هدف" onClick={useExample}><Plus aria-hidden="true" /></button>
              <span id="entry-input-help"><CornerDownLeft aria-hidden="true" /><span><bdi>Enter</bdi> برای ثبت <span className="entry-newline-help">· <bdi>Shift + Enter</bdi> خط جدید</span></span></span>
            </div>
            <button className="entry-send" type="submit" aria-label="ورود به فضای کاری"><ArrowLeft aria-hidden="true" /></button>
          </div>
        </div>
        {errors.goalNote && <p className="entry-error" id="entryNoteError" role="alert">{errors.goalNote.message}</p>}
        <div className="entry-draft-meta">
          <p id="entry-save-status" role="status" aria-live="polite">{saved && <><Check aria-hidden="true" /> {persistent ? "هدفت ذخیره شد." : "هدفت در این تب ثبت شد."}</>}</p>
          <span id="entry-character-count" aria-label={`${persianNumber.format(goalNote.length)} از ۲۰۰۰ نویسه`}>{persianNumber.format(goalNote.length)} / ۲۰۰۰</span>
        </div>
        <div className="entry-footer-note">
          <Link className="entry-demo-link" href="/workspace/home">مستقیم به نمونه برو <ArrowLeft aria-hidden="true" /></Link>
          <span>{persistent ? "پیش‌نویس فقط در همین مرورگر ذخیره می‌شود." : "ذخیره در مرورگر در دسترس نیست؛ پیش‌نویس فقط در این تب نگه داشته می‌شود."}</span>
          <span>نمونهٔ هدف نمایشی است؛ بررسی زنده‌ای انجام نمی‌شود.</span>
        </div>
      </footer>
    </form>
  </main>;
}
