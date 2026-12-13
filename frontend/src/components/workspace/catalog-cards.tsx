"use client";

import { Bookmark, Check, Clock3, Eye, Layers, LoaderCircle, Package, TrendingUp } from "lucide-react";
import Image from "next/image";
import type { Ad, CatalogKind, CatalogRecord, MediaAsset, Product, Shop, ShopSummary } from "@/lib/api/catalog";
import "./catalog-cards.css";

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const persianNumber = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const numeric = (value: string | number | null | undefined) => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const compact = (value: string | number | null | undefined) => numeric(value) === null ? "—" : compactNumber.format(Number(value));
const number = (value: string | number | null | undefined) => numeric(value) === null ? "—" : persianNumber.format(Number(value));
const money = (value: string | null | undefined, currency: string | undefined) => numeric(value) === null || !currency ? "—" : `${compact(value)} ${currency}`;
const percentage = (value: string | null | undefined) => numeric(value) === null ? "—" : `${number(value)}٪`;
const ratio = (value: string | null | undefined) => numeric(value) === null ? "—" : `${number(value)}×`;

export function CatalogMedia({ asset, className = "", label = "تصویر نمونه" }: { asset: MediaAsset | null | undefined; className?: string; label?: string }) {
  if (!asset) return <span className={`catalog-media catalog-media-missing ${className}`} role="img" aria-label="تصویر در دسترس نیست"><Package aria-hidden="true" /></span>;
  const { source_width: sw, source_height: sh, crop_x: x, crop_y: y, crop_width: w, crop_height: h } = asset;
  const cropped = [x, y, w, h].some((value) => value !== null && value !== undefined);
  const validCrop = sw && sh && w && h && x !== null && x !== undefined && y !== null && y !== undefined && sw > 0 && sh > 0 && w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= sw && y + h <= sh;
  if (cropped && !validCrop) return <span className={`catalog-media catalog-media-missing ${className}`} role="img" aria-label="تصویر در دسترس نیست"><Package aria-hidden="true" /></span>;
  return <span className={`catalog-media ${className}`} role="img" aria-label={label}>
    {validCrop ? <svg viewBox={`${x} ${y} ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true"><image href={asset.path} width={sw} height={sh} /></svg>
      : <Image src={asset.path} alt="" fill sizes="(max-width: 640px) 90vw, (max-width: 1000px) 42vw, 30vw" />}
  </span>;
}

function ShopIdentity({ shop, onOpen }: { shop: ShopSummary; onOpen: () => void }) {
  return <button type="button" className="catalog-identity" onClick={onOpen} aria-label={`جزئیات فروشگاه ${shop.name}`}>
    <span className="catalog-shop-initial" style={{ backgroundColor: shop.color || "#f2e8e9" }} aria-hidden="true">{shop.initial || shop.name.slice(0, 1)}</span>
    <span className="catalog-identity-copy"><strong dir="ltr">{shop.name}</strong><small dir="ltr">{shop.domain}</small></span>
  </button>;
}

type Actions = {
  onOpen: (kind: CatalogKind, id: string) => void;
  onSave: (kind: CatalogKind, id: string) => void;
  savedIds?: Set<string>;
  savingId?: string;
};
function SaveButton({ kind, item, onSave, savedIds, savingId }: { kind: CatalogKind; item: CatalogRecord } & Pick<Actions, "onSave" | "savedIds" | "savingId">) {
  const saved = savedIds?.has(item.id) ?? false;
  const title = "title" in item ? item.title : item.name;
  const busy = savingId === item.id;
  return <button type="button" className={`catalog-save${saved ? " is-saved" : ""}`} aria-label={`${saved ? "حذف از ذخیره‌شده‌ها" : "ذخیره"}: ${title}`} aria-pressed={saved} disabled={busy} onClick={() => onSave(kind, item.id)}>
    {busy ? <LoaderCircle aria-hidden="true" className="catalog-spinner" /> : saved ? <Check aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
  </button>;
}

function AdCard({ item, actions }: { item: Ad; actions: Actions }) {
  const metric = item.latest_metrics;
  const platform = { meta: "Meta", tiktok: "TikTok", youtube: "YouTube" }[item.platform];
  return <article className="catalog-card catalog-ad" data-card="ads" data-record-id={item.id}>
    <header className="catalog-card-header"><ShopIdentity shop={item.shop} onOpen={() => actions.onOpen("shops", item.shop.id)} /><span className="catalog-platform" dir="ltr">{platform}</span></header>
    <div className="catalog-delivery"><span><Clock3 aria-hidden="true" />{number(metric?.active_days)} روز فعال</span><span>{item.country.flag || item.country.code} {item.country.label}</span></div>
    <div className="catalog-ad-metrics"><span><Eye aria-hidden="true" /><bdi>{compact(metric?.reach_count)}</bdi><small>دسترسی</small></span><span><bdi>{money(metric?.spend_amount, metric?.currency)}</bdi><small>هزینهٔ نمونه</small></span><span><Layers aria-hidden="true" />{number(metric?.variant_count)}<small>نسخه</small></span></div>
    <button type="button" className="catalog-cover" onClick={() => actions.onOpen("ads", item.id)} aria-label={`جزئیات تبلیغ ${item.title}`}><CatalogMedia asset={item.primary_media} label={item.title} /><span className="catalog-format">{item.format === "video" ? "تصویر نمونهٔ تبلیغ ویدیویی" : "تبلیغ تصویری"}</span></button>
    <div className="catalog-ad-title"><h3 title={item.title}>{item.title}</h3><span>بازده نمونه <bdi>{ratio(metric?.roas_ratio)}</bdi></span></div>
    <div className="catalog-landing"><button type="button" onClick={() => actions.onOpen("shops", item.shop.id)}><small>صفحهٔ مقصد</small><span dir="ltr">{item.shop.domain}</span></button><CatalogMedia asset={item.product.primary_media} className="catalog-landing-thumb" label={item.product.name} /></div>
    <footer className="catalog-card-footer"><button type="button" className="catalog-button" onClick={() => actions.onOpen("ads", item.id)}>تحلیل تبلیغ</button><SaveButton kind="ads" item={item} {...actions} /></footer>
  </article>;
}

function ProductCard({ item, actions }: { item: Product; actions: Actions }) {
  const metric = item.latest_metrics;
  return <article className="catalog-card catalog-product" data-card="products" data-record-id={item.id}>
    <button type="button" className="catalog-product-cover" onClick={() => actions.onOpen("products", item.id)} aria-label={`جزئیات محصول ${item.name}`}><CatalogMedia asset={item.primary_media} label={item.name} /></button>
    <div className="catalog-product-body"><span className="catalog-category">{item.category.label}</span><h3 title={item.name}>{item.name}</h3>{item.english_name && <p className="catalog-product-english" dir="ltr" title={item.english_name}>{item.english_name}</p>}
      <strong className="catalog-price" dir="ltr">{money(metric?.price_amount, metric?.currency)}</strong>
      <div className="catalog-product-metrics"><span>{number(metric?.active_ads_count)} تبلیغ فعالِ گزارش‌شده</span><span><TrendingUp aria-hidden="true" />{percentage(metric?.growth_percent)} رشد نمونه</span></div>
      <ShopIdentity shop={item.shop} onOpen={() => actions.onOpen("shops", item.shop.id)} />
      <div className="catalog-related" aria-label="تبلیغ‌های مرتبط">{item.related_ads.slice(0, 3).map((ad) => <button type="button" key={ad.id} onClick={() => actions.onOpen("ads", ad.id)} aria-label={`تبلیغ مرتبط: ${ad.title}`}><CatalogMedia asset={ad.primary_media} label={ad.title} /></button>)}<small>{number(item.actual_ads_count)} تبلیغ موجود</small></div>
    </div>
    <footer className="catalog-card-footer"><button type="button" className="catalog-button" onClick={() => actions.onOpen("products", item.id)}>بررسی محصول</button><SaveButton kind="products" item={item} {...actions} /></footer>
  </article>;
}

function ShopCard({ item, actions }: { item: Shop; actions: Actions }) {
  const metric = item.latest_metrics;
  return <article className="catalog-card catalog-shop" data-card="shops" data-record-id={item.id}>
    <ShopIdentity shop={item} onOpen={() => actions.onOpen("shops", item.id)} />
    <div className="catalog-country"><span>{item.country.flag || item.country.code} {item.country.label}</span><span className="catalog-growth">{percentage(metric?.growth_30d_percent)} رشد ۳۰روزه</span></div>
    <div className="catalog-shop-gallery">{item.gallery.slice(0, 3).map(({ media }) => <CatalogMedia key={media.key} asset={media} label={`تصویر نمونهٔ ${item.name}`} />)}</div>
    <div className="catalog-shop-stats"><div><strong dir="ltr">{money(metric?.daily_revenue_estimate_amount, metric?.currency)}</strong><small>درآمد روزانهٔ تخمینی</small></div><div><strong dir="ltr">{compact(metric?.monthly_visits_count)}</strong><small>بازدید ماهانه</small></div></div>
    <p className="catalog-shop-records">{number(item.actual_products_count)} محصول و {number(item.actual_ads_count)} تبلیغ موجود</p>
    <footer className="catalog-card-footer"><button type="button" className="catalog-button" onClick={() => actions.onOpen("shops", item.id)}>تحلیل فروشگاه</button><SaveButton kind="shops" item={item} {...actions} /></footer>
  </article>;
}

export function CatalogCards({ kind, items, ...actions }: { kind: CatalogKind; items: CatalogRecord[] } & Actions) {
  return <div className="catalog-results"><div className="catalog-grid">{items.map((item) => {
    if (kind === "ads" && "title" in item) return <AdCard key={item.id} item={item} actions={actions} />;
    if (kind === "products" && "actual_ads_count" in item && "shop" in item) return <ProductCard key={item.id} item={item} actions={actions} />;
    if (kind === "shops" && "domain" in item) return <ShopCard key={item.id} item={item} actions={actions} />;
    return null;
  })}</div></div>;
}
