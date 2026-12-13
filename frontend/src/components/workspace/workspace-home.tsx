"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Bell, Bookmark, ChartNoAxesCombined, ChevronDown, House, Menu, Moon, Package, Plus, Search, Settings2, Store, Sun, Target, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getCurrentUser, type SessionUser } from "@/lib/api/auth";
import { fetchCatalog, fetchDetail, fetchGrowingShops, fetchHome, fetchOverview, type CatalogKind, type Ad, type Product, type Shop } from "@/lib/api/catalog";
import { CatalogCards, CatalogMedia } from "./catalog-cards";
import { ProjectPanel, ProjectProvider, useProject } from "./project-panel";
import "./workspace-home.css";

const kinds: CatalogKind[] = ["ads", "products", "shops"];
const labels = { ads: "تبلیغات", products: "محصولات", shops: "فروشگاه‌ها" };
const fa = (value: number) => new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 }).format(value);
const THEME_KEY = "nama-analyze-workspace-v1";
const themeEvent = "nama:workspace-theme";
function subscribeTheme(callback: () => void) { window.addEventListener("storage", callback); window.addEventListener(themeEvent, callback); return () => { window.removeEventListener("storage", callback); window.removeEventListener(themeEvent, callback); }; }
let memoryTheme = "light";
function readTheme() { try { const value = window.localStorage.getItem(THEME_KEY); return value === "dark" || value === "light" ? value : memoryTheme; } catch { return memoryTheme; } }
function writeTheme(theme: string) { memoryTheme = theme; try { window.localStorage.setItem(THEME_KEY, theme); } catch { /* Tab-only fallback. */ } window.dispatchEvent(new Event(themeEvent)); }
async function privateRequest(path: string, method = "GET", body?: object): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    const csrf = await fetch("/api/v1/auth/csrf/", { credentials: "same-origin", cache: "no-store" });
    if (!csrf.ok) throw new Error("Request failed");
    const token: unknown = await csrf.json();
    if (!token || typeof token !== "object" || !("csrfToken" in token) || typeof token.csrfToken !== "string") throw new Error("Invalid response");
    headers["X-CSRFToken"] = token.csrfToken;
    if (body) headers["Content-Type"] = "application/json";
  }
  const response = await fetch(`/api/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Request failed");
  return response.status === 204 ? null : response.json();
}
type SavedMap = Record<CatalogKind, Set<string>>;
function parseSaved(value: unknown): Set<string> {
  if (!value || typeof value !== "object" || !("results" in value) || !Array.isArray(value.results)) throw new Error("Invalid response");
  return new Set(value.results.map((item: unknown) => { if (!item || typeof item !== "object" || !("target_id" in item) || typeof item.target_id !== "string") throw new Error("Invalid response"); return item.target_id; }));
}
type Panel = { type: "catalog"; kind: CatalogKind; search: string } | { type: "detail"; kind: CatalogKind; id: string }
  | { type: "profile" } | { type: "reports" } | { type: "saved" } | { type: "notifications" };

function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => { dialog.close(); }; }, []);
  return <dialog ref={ref} className="ws-dialog" aria-labelledby="workspace-dialog-title" onClose={close} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <header><h2 id="workspace-dialog-title">{title}</h2><button type="button" className="ws-icon" aria-label="بستن پنجره" onClick={close}><X /></button></header>
    <div className="ws-dialog-content">{children}</div>
  </dialog>;
}
function QueryState({ pending, error, retry, empty = false }: { pending: boolean; error: boolean; retry: () => void; empty?: boolean }) {
  return pending ? <div className="ws-loading" role="status">در حال دریافت داده‌ها…<span /><span /><span /></div> : error ? <div className="ws-error" role="alert">داده‌ها دریافت نشدند.<button type="button" onClick={retry}>تلاش دوباره</button></div> : empty ? <p className="ws-empty" role="status">موردی پیدا نشد. عبارت جست‌وجو را تغییر بده.</p> : null;
}


////// work space for home page (CRM)

export function WorkspaceHome() {
  const session = useQuery({ queryKey: ["session"], queryFn: ({ signal }) => getCurrentUser(signal) });
  return <ProjectProvider user={session.data ?? null}><Home user={session.data ?? null} /></ProjectProvider>;
}
function Home({ user }: { user: SessionUser | null }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light");
  const project = useProject();
  const client = useQueryClient();
  const [kind, setKind] = useState<CatalogKind>("ads");
  const [selection, setSelection] = useState(4);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const home = useQuery({ queryKey: ["home", selection], queryFn: ({ signal }) => fetchHome(selection, signal), placeholderData: keepPreviousData });
  const bookmarks = useQuery({ queryKey: ["bookmarks", user?.id, project.workspaceId], queryFn: async () => {
    const values = await Promise.all(kinds.map((item) => privateRequest(`workspaces/${project.workspaceId}/saved/${item}/`).then(parseSaved)));
    return Object.fromEntries(kinds.map((item, index) => [item, values[index]])) as SavedMap;
  }, enabled: Boolean(user && project.workspaceId) });
  const save = useMutation({ mutationFn: async ({ type, id }: { type: CatalogKind; id: string }) => {
    await privateRequest(`workspaces/${project.workspaceId}/saved/${type}/${id}/`, bookmarks.data?.[type].has(id) ? "DELETE" : "PUT");
  }, onSuccess: () => { void client.invalidateQueries({ queryKey: ["bookmarks", user?.id, project.workspaceId] }); setNotice("ذخیره‌شده‌ها به‌روز شدند."); }, onError: () => setNotice("ذخیره انجام نشد؛ دوباره تلاش کن.") });
  function onSave(type: CatalogKind, id: string) {
    if (!user || !project.workspaceId) { setNotice(user ? "ابتدا پروژه‌ات را در پروفایل کامل کن." : "برای ذخیرهٔ یافته‌ها وارد حسابت شو."); setPanel({ type: "profile" }); return; }
    if (!save.isPending) save.mutate({ type, id });
  }
  const onOpen = (type: CatalogKind, id: string) => setPanel({ type: "detail", kind: type, id });
  function openCatalog(type: CatalogKind, search = "") { setPanel({ type: "catalog", kind: type, search }); setMenu(false); }
  function nav(value: string) { setMenu(false); if (kinds.includes(value as CatalogKind)) openCatalog(value as CatalogKind); else if (value === "home") window.scrollTo({ top: 0 }); else setPanel({ type: value as "reports" | "saved" }); }
  useEffect(() => { if (menu) menuRef.current?.showModal(); else menuRef.current?.close(); }, [menu]);
  useEffect(() => { const listener = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); searchRef.current?.focus(); } }; window.addEventListener("keydown", listener); return () => window.removeEventListener("keydown", listener); }, []);
  const featured = home.data ? ({ ads: home.data.featured_ads, products: home.data.featured_products, shops: home.data.featured_shops }) : null;
  const media = home.data ? [...home.data.featured_ads.map((item) => item.primary_media), ...home.data.featured_products.map((item) => item.primary_media), ...home.data.featured_shops.map((item) => item.gallery?.[0]?.media)] : [];
  const sidebar = <>
    <Link href="/workspace/home" className="ws-brand"><Image src="/mark.svg" alt="نشان نما" width={31} height={31} /><span><strong>NAMA</strong><small>ANALYZE / INTELLIGENCE</small></span></Link>
    <button className="ws-workspace-picker" onClick={() => { setMenu(false); setPanel({ type: "profile" }); }}><span className="ws-workspace-icon">{project.name.slice(0, 1)}</span><span>{project.name}</span><ChevronDown /></button>
    <span className="ws-nav-label">فضای تحلیل</span><nav aria-label="راهبری Analyze">{[
      ["home", "خانه", "Home", House], ["ads", "تبلیغات", "Ads", Target], ["products", "محصولات", "Products", Package], ["shops", "فروشگاه‌ها", "Shops", Store], ["reports", "گزارش و تحلیل", "Reports", ChartNoAxesCombined], ["saved", "ذخیره‌شده‌ها", "Saved", Bookmark],
    ].map(([key, label, english, Icon]) => { const Mark = Icon as typeof House; return <button type="button" key={String(key)} data-nav={String(key)} className={`ws-nav-item${key === "home" ? " active" : ""}`} aria-current={key === "home" ? "page" : undefined} onClick={() => nav(String(key))}><Mark /><span>{String(label)}</span><small lang="en">{String(english)}</small></button>; })}</nav>
    <span className="ws-nav-label ws-report-label">گزارش‌های من</span><button className="ws-add-report" onClick={() => { setMenu(false); setPanel({ type: "reports" }); }}><Plus /> ساخت اولین گزارش</button>
    <div className="ws-side-callout"><h3>روشن‌تر ببین. بهتر تصمیم بگیر.</h3><p>تبلیغ، محصول و فروشگاه را کنار هم بررسی کن.</p><button onClick={() => { setMenu(false); setPanel({ type: "reports" }); }}>نمای کلی بازار <ArrowLeft /></button></div>
    <button className="ws-profile-button" onClick={() => { setMenu(false); setPanel({ type: "profile" }); }}><span className="ws-avatar">{(user?.display_name || "نما").slice(0, 1)}</span><span>{user?.display_name || "مهمان نما"}<small>{user ? "فضای شخصی" : "مرور داده‌های نمایشی"}</small></span><Settings2 /></button>
  </>;
  return <div className="ws-app" data-theme={theme}>
    <a className="ws-skip" href="#workspace-content">رفتن به محتوای صفحه</a>
    <aside className="ws-sidebar">{sidebar}</aside>
    <dialog className="ws-mobile-nav" ref={menuRef} onClose={() => setMenu(false)} aria-label="راهبری Analyze"><button className="ws-icon ws-drawer-close" aria-label="بستن منو" onClick={() => setMenu(false)}><X /></button>{sidebar}</dialog>
    <div className="ws-main"><header className="ws-topbar">
      <button className="ws-icon ws-menu-toggle" aria-label="بازکردن منو" onClick={() => setMenu(true)}><Menu /></button><div className="ws-breadcrumb"><span lang="en">Analyze</span><span>/</span><strong>خانه</strong></div>
      <form className="ws-search" onSubmit={(event) => { event.preventDefault(); openCatalog(kind, searchRef.current?.value.trim() || ""); }}><Search /><label className="sr-only" htmlFor="workspaceSearch">جست‌وجو در نما</label><input id="workspaceSearch" ref={searchRef} type="search" placeholder="جست‌وجوی تبلیغ، محصول یا فروشگاه…" /><kbd dir="ltr">Ctrl K</kbd></form>
      <div className="ws-top-actions"><span className="ws-demo-badge">نسخهٔ نمایشی</span><button className="ws-icon ws-theme-toggle" aria-label="تغییر تم فضای کاری" onClick={() => writeTheme(theme === "light" ? "dark" : "light")}>{theme === "light" ? <Moon /> : <Sun />}</button><button className="ws-icon" aria-label="اعلان‌ها" onClick={() => setPanel({ type: "notifications" })}><Bell /></button><button className="ws-button primary ws-new-report" onClick={() => setPanel({ type: "reports" })}><Plus /><span>گزارش جدید</span></button></div>
    </header>
    <main className="ws-content" id="workspace-content" tabIndex={-1}>
      <section className="ws-hero"><Image className="ws-hero-mark" src="/mark.svg" alt="" width={38} height={38} priority /><span className="ws-eyebrow" lang="en">YOUR MARKET, IN FOCUS</span><h1>{user?.display_name ? `${user.display_name}، ` : ""}فرصت بعدی را <em>روشن‌تر</em> ببین.</h1><p>دستیار تحلیل بازار تو؛ از کشف تبلیغات و محصولات<br className="ws-desktop-break" /> تا شناخت فروشگاه‌های رو به رشد، همه در یک فضای کاری.</p>
        <form className="ws-hero-ask" onSubmit={(event) => { event.preventDefault(); const text = new FormData(event.currentTarget).get("question"); openCatalog(kind, typeof text === "string" ? text.trim() : ""); }}><label className="sr-only" htmlFor="heroQuestion">جست‌وجو در داده‌های نمونه</label><input id="heroQuestion" name="question" placeholder="دربارهٔ چه بازار، محصول یا رقیبی کنجکاوی؟" maxLength={200} /><button className="ws-button black" type="submit">جست‌وجو <ArrowLeft /></button></form>
        <div className="ws-hero-prompts">{[["تبلیغات رو به رشد را از کجا پیدا کنم؟", "ads", Target], ["کدام فروشگاه‌ها سریع‌تر رشد می‌کنند؟", "shops", ChartNoAxesCombined], ["محصولات هر دسته را مقایسه کن.", "products", Package]].map(([text, type, Icon]) => { const Mark = Icon as typeof House; return <button className="ws-prompt" key={String(type)} onClick={() => openCatalog(type as CatalogKind)}><Mark /><span>{String(text)}</span></button>; })}</div>
      </section>
      <div className="ws-setup-grid">{[[Target, "بازارت را مشخص کن", "نمونه‌های مرتبط با بازار خودت را مرور کن.", "شروع کاوش", "ads"], [Store, "رقیبت را زیر نظر بگیر", "فروشگاه و تبلیغ‌های مرتبط را یک‌جا ببین.", "مرور فروشگاه‌ها", "shops"], [ChartNoAxesCombined, "اولین گزارشت را بساز", "یافته‌ها را کنار هم قرار بده و مقایسه کن.", "ساخت گزارش", "reports"]].map(([Icon, title, text, action, type]) => { const Mark = Icon as typeof House; return <article className="ws-setup" key={String(title)}><span><Mark /></span><div><h2>{String(title)}</h2><p>{String(text)}</p><button onClick={() => nav(String(type))}>{String(action)} <ArrowLeft /></button></div></article>; })}</div>
      <section className="ws-promos"><article className="ws-promo"><div><span className="ws-eyebrow">DISCOVER THE SIGNAL</span><h2>تبلیغ را ببین.<br />دلیل اثرگذاری‌اش را کشف کن.</h2><p>از پیام و قالب تا فعالیت و عملکرد؛ سرنخ‌ها را کنار هم بچین.</p><button onClick={() => openCatalog("ads")}>کاوش تبلیغات <ArrowLeft /></button></div><div className="ws-promo-media" aria-hidden="true"><CatalogMedia asset={media[0]} /><CatalogMedia asset={media[1]} /></div></article><article className="ws-promo ws-promo-red"><div><span className="ws-eyebrow">WATCH WHAT&apos;S GROWING</span><h2>قبل از همه،<br />رشد را پیدا کن.</h2><p>فروشگاه‌ها، محصولات و تبلیغات مرتبط با بازار تو.</p><button onClick={() => openCatalog("shops")}>کشف فروشگاه‌ها <ArrowLeft /></button></div><ArrowUpRight className="ws-promo-arrow" /></article></section>
      <section id="home-featured" className="ws-section" aria-labelledby="featured-title"><div className="ws-section-head"><div><h2 id="featured-title">منتخب‌های بازار</h2><p>مرور نمونهٔ تبلیغات، محصولات و فروشگاه‌های رو به رشد.</p></div><span className="ws-muted">داده‌های نمایشی</span></div>
        <div className="ws-selections" aria-label="مرور انتخاب‌های نمونه">{Array.from({ length: 10 }, (_, index) => <button key={index} data-index={index} className={`ws-selection${selection === index ? " active" : ""}`} aria-pressed={selection === index} aria-label={`انتخاب نمونهٔ ${fa(index + 1)}`} onClick={() => setSelection(index)}><CatalogMedia asset={media.length ? media[index % media.length] : null} /><span>نمونهٔ {fa(index + 1)}<small>{selection === index ? "منتخب دمو" : "انتخاب آماده"}</small></span></button>)}</div>
        <div className="ws-results"><div className="ws-tabs" role="tablist" aria-label="نوع منتخب‌ها">{kinds.map((item) => <button type="button" role="tab" key={item} className={`ws-tab${kind === item ? " active" : ""}`} data-kind={item} tabIndex={kind === item ? 0 : -1} onKeyDown={(event) => { const index = kinds.indexOf(item); const next = event.key === "ArrowLeft" ? (index + 1) % kinds.length : event.key === "ArrowRight" ? (index + kinds.length - 1) % kinds.length : event.key === "Home" ? 0 : event.key === "End" ? kinds.length - 1 : -1; if (next >= 0) { event.preventDefault(); setKind(kinds[next]); document.getElementById(`tab-${kinds[next]}`)?.focus(); } }} aria-selected={kind === item} aria-controls="featured-results" id={`tab-${item}`} onClick={() => setKind(item)}>{labels[item]} {home.data && <small>{fa(home.data.available_record_counts[item])}</small>}</button>)}</div><button className="ws-text" onClick={() => openCatalog(kind)}>دیدن همهٔ {labels[kind]} <ArrowLeft /></button></div>
        <div id="featured-results" role="tabpanel" aria-labelledby={`tab-${kind}`} aria-busy={home.isFetching} className={home.isError ? "ws-home-error" : undefined}>
          <QueryState pending={home.isPending} error={home.isError} retry={() => void home.refetch()} empty={Boolean(featured && featured[kind].length === 0)} />
          {featured && !home.isError && <CatalogCards kind={kind} items={featured[kind]} onOpen={onOpen} onSave={onSave} savedIds={bookmarks.data?.[kind]} savingId={save.isPending ? save.variables.id : undefined} />}
        </div>
      </section>
      <section id="home-insights" className="ws-insights"><Insights openShop={(id) => onOpen("shops", id)} /></section>
      <footer className="ws-page-footer"><span>داده‌ها، رشد و درآمدهای این دمو نمونه‌اند؛ پژوهش زنده انجام نمی‌شود.</span><span lang="en">NAMA / ANALYZE ONLY</span></footer>
    </main></div>
    <p className="ws-notice" role="status" aria-live="polite">{notice}</p>
    {panel && <Dialog title={panel.type === "profile" ? "پروفایل پروژه" : panel.type === "reports" ? "گزارش و تحلیل" : panel.type === "saved" ? "ذخیره‌شده‌ها" : panel.type === "notifications" ? "اعلان‌ها" : panel.type === "detail" ? "جزئیات نمونه" : `مرور ${labels[panel.kind]}`} close={() => setPanel(null)}>
      {panel.type === "profile" ? <ProjectPanel /> : panel.type === "notifications" ? <p className="ws-empty">اعلان تازه‌ای وجود ندارد. این نسخه اعلان زندهٔ بازار ارسال نمی‌کند.</p> : panel.type === "detail" ? <Detail kind={panel.kind} id={panel.id} /> : panel.type === "reports" ? <Reports openShop={(id) => onOpen("shops", id)} /> : panel.type === "saved" ? <Saved saved={bookmarks.data} error={bookmarks.isError} retry={() => void bookmarks.refetch()} pending={bookmarks.isPending && Boolean(project.workspaceId)} onOpen={onOpen} onSave={onSave} /> : <Collection kind={panel.kind} initialSearch={panel.search} onOpen={onOpen} onSave={onSave} saved={bookmarks.data?.[panel.kind]} />}
    </Dialog>}
  </div>;
}


/////// UI Cleanside

function Insights({ openShop }: { openShop: (id: string) => void }) {
  const overview = useQuery({ queryKey: ["overview", "ads"], queryFn: ({ signal }) => fetchOverview(signal) });
  const shops = useQuery({ queryKey: ["growing-shops"], queryFn: ({ signal }) => fetchGrowingShops(signal) });
  const maximum = Math.max(1, ...(shops.data?.results.map((item) => Number(item.latest_metrics?.growth_30d_percent) || 0) ?? []));
  return <><article className="ws-chart-panel"><h2>یک نگاه به نبض بازار</h2><p className="ws-muted">میانگین شاخص نسبی نمونه‌ها · بدون تاریخ</p><QueryState pending={overview.isPending} error={overview.isError} retry={() => void overview.refetch()} empty={Boolean(overview.data && !overview.data.trend_points.length)} />
    {overview.data?.trend_points.length ? <><div className="ws-chart" dir="ltr"><ResponsiveContainer width="100%" height="100%"><AreaChart data={overview.data.trend_points} accessibilityLayer><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="index" tick={{ fontSize: 10, fill: "var(--muted)" }} /><YAxis width={35} tick={{ fontSize: 10, fill: "var(--muted)" }} /><Tooltip labelFormatter={(value) => `شاخص ${value}`} contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", color: "var(--ink)", borderRadius: 8 }} /><Area dataKey="value" name="مقدار نسبی" stroke="var(--red)" fill="var(--pink)" strokeWidth={2} isAnimationActive={false} /></AreaChart></ResponsiveContainer></div><p className="ws-chart-note">{overview.data.period_notice}</p></> : null}</article>
    <article className="ws-chart-panel"><h2>فروشگاه‌های در حال رشد</h2><p className="ws-muted">رشد ۳۰روزهٔ نمایشی · سه نمونه برای بررسی</p><QueryState pending={shops.isPending} error={shops.isError} retry={() => void shops.refetch()} empty={Boolean(shops.data && !shops.data.results.length)} /><div className="ws-bars">{shops.data?.results.map((shop) => <div className="ws-bar" key={shop.id}><button dir="ltr" onClick={() => openShop(shop.id)}>{shop.name}</button><span><i style={{ inlineSize: `${Math.max(0, Number(shop.latest_metrics?.growth_30d_percent) || 0) / maximum * 100}%` }} /></span><strong dir="ltr">{shop.latest_metrics?.growth_30d_percent == null ? "—" : `${fa(Number(shop.latest_metrics.growth_30d_percent))}%`}</strong></div>)}</div></article></>;
}
function Collection({ kind, initialSearch, onOpen, onSave, saved }: { kind: CatalogKind; initialSearch: string; onOpen: (kind: CatalogKind, id: string) => void; onSave: (kind: CatalogKind, id: string) => void; saved?: Set<string> }) {
  const [search, setSearch] = useState(initialSearch);
  const [text, setText] = useState(initialSearch);
  const result = useQuery({ queryKey: ["catalog", kind, search], queryFn: ({ signal }) => fetchCatalog(kind, { search, page_size: 100 }, signal) });
  return <><form className="ws-collection-search" onSubmit={(event) => { event.preventDefault(); setSearch(text.trim()); }}><label className="sr-only" htmlFor="collectionSearch">جست‌وجو در {labels[kind]}</label><input id="collectionSearch" value={text} onChange={(event) => setText(event.target.value)} type="search" maxLength={200} /><button className="ws-button primary" type="submit">جست‌وجو</button></form><p className="ws-muted">{result.data ? `${fa(result.data.count)} مورد نمایشی` : "داده‌های نمایشی"}</p><QueryState pending={result.isPending} error={result.isError} retry={() => void result.refetch()} empty={Boolean(result.data && !result.data.results.length)} />{result.data && <CatalogCards kind={kind} items={result.data.results} onOpen={onOpen} onSave={onSave} savedIds={saved} />}</>;
}
function Detail({ kind, id }: { kind: CatalogKind; id: string }) {
  const result = useQuery({ queryKey: ["detail", kind, id], queryFn: ({ signal }) => fetchDetail(kind, id, signal) });
  const item = result.data;
  const title = item && ("title" in item ? item.title : item.name);
  const asset = item && ("primary_media" in item ? item.primary_media : (item as Shop).gallery?.[0]?.media);
  return <><QueryState pending={result.isPending} error={result.isError} retry={() => void result.refetch()} />{item && <div className="ws-detail"><CatalogMedia asset={asset} label={title} /><div><span className="ws-demo-badge">نمونهٔ نمایشی</span><h3>{title}</h3><p>{"copy" in item ? (item as Ad).copy : "description" in item ? (item as Product).description : (item as Shop).domain}</p><p className="ws-muted">تاریخ مشاهده: {item.observed_on ?? "در دسترس نیست"}</p>{"format" in item && item.format === "video" && <p className="ws-muted">این نمونه فقط تصویر بندانگشتی دارد؛ ویدیویی برای پخش موجود نیست.</p>}<dl className="ws-metric-list">{Object.entries(item.latest_metrics ?? {}).filter(([key, value]) => !["id", "ad", "shop", "product", "trend", "imported_at", "source_reference"].includes(key) && value !== null && typeof value !== "object").map(([key, value]) => <div key={key}><dt dir="ltr">{metricLabels[key] ?? key}</dt><dd dir="auto">{String(value)}</dd></div>)}</dl></div></div>}</>;
}
const metricLabels: Record<string, string> = { active_days: "روزهای فعالیت", reach_count: "دسترسی نمونه", likes_count: "پسندها", spend_amount: "هزینهٔ نمونه", roas_ratio: "ROAS", ctr_percent: "نرخ کلیک (%)", variant_count: "نسخه‌ها", currency: "واحد پول", price_amount: "قیمت", active_ads_count: "تعداد تبلیغ فعال گزارش‌شده", growth_percent: "رشد (%)", daily_revenue_estimate_amount: "برآورد درآمد روزانه", monthly_visits_count: "بازدید ماهانه", growth_30d_percent: "رشد ۳۰روزه (%)", total_ads_count: "کل تبلیغات گزارش‌شده", reported_products_count: "تعداد محصول گزارش‌شده", source_kind: "منبع", value_kind: "ماهیت مقدار" };
function Saved({ saved, pending, error, retry, onOpen, onSave }: { saved?: SavedMap; pending: boolean; error: boolean; retry: () => void; onOpen: (kind: CatalogKind, id: string) => void; onSave: (kind: CatalogKind, id: string) => void }) {
  const project = useProject();
  const [kind, setKind] = useState<CatalogKind>("ads");
  const list = useQuery({ queryKey: ["catalog", kind, "saved"], queryFn: ({ signal }) => fetchCatalog(kind, { page_size: 100 }, signal), enabled: Boolean(project.workspaceId) });
  if (!project.user) return <p className="ws-empty">برای دیدن ذخیره‌شده‌ها <Link href="/auth/login?next=/workspace/home">وارد حساب شو</Link>.</p>;
  if (!project.workspaceId) return <p className="ws-empty">ابتدا از پروفایل، پروژه‌ات را کامل کن.</p>;
  const items = list.data?.results.filter((item) => saved?.[kind].has(item.id)) ?? [];
  return <><div className="ws-tabs">{kinds.map((item) => <button className={`ws-tab${item === kind ? " active" : ""}`} key={item} onClick={() => setKind(item)}>{labels[item]} {fa(saved?.[item].size ?? 0)}</button>)}</div><QueryState pending={pending || list.isPending} error={error || list.isError} retry={() => { retry(); void list.refetch(); }} empty={!pending && !list.isPending && !items.length} />{!error && !list.isError && <CatalogCards kind={kind} items={items} onOpen={onOpen} onSave={onSave} savedIds={saved?.[kind]} />}</>;
}
function Reports({ openShop }: { openShop: (id: string) => void }) {
  const project = useProject();
  const [name, setName] = useState("");
  const client = useQueryClient();
  const save = useMutation({ mutationFn: () => privateRequest(`workspaces/${project.workspaceId}/reports/`, "POST", { name: name.trim(), report_type: "ads", period_days: 30, filters: {} }), onSuccess: () => void client.invalidateQueries({ queryKey: ["reports", project.workspaceId] }) });
  return <><p className="ws-muted">گزارش نمونهٔ تبلیغات؛ شاخص‌ها بدون تاریخ‌اند و بازهٔ زمانی روی آن‌ها اعمال نشده است.</p><div className="ws-insights"><Insights openShop={openShop} /></div>{project.user && project.workspaceId ? <form className="ws-collection-search" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate(); }}><label className="sr-only" htmlFor="reportName">نام گزارش</label><input id="reportName" required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="نام گزارش نمونه" /><button type="submit" className="ws-button primary" disabled={save.isPending || !name.trim()}>ذخیرهٔ گزارش</button></form> : <p className="ws-muted">برای نگه داشتن گزارش، وارد حسابت شو و پروژه‌ات را کامل کن.</p>}{save.isSuccess && <p role="status">گزارش در این فضای کاری ذخیره شد.</p>}{save.isError && <p className="ws-error" role="alert">گزارش ذخیره نشد؛ دوباره تلاش کن.</p>}</>;
}
