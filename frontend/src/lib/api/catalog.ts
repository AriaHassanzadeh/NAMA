import { z } from "zod";
import type { components } from "./generated";

type Schemas = components["schemas"];
export type CatalogKind = "ads" | "products" | "shops";
export type MediaAsset = Schemas["MediaAsset"];
export type ShopSummary = Schemas["ShopSummary"];
export type ProductSummary = Omit<Schemas["ProductSummary"], "primary_media"> & { primary_media: MediaAsset | null };
export type AdPreview = Omit<Schemas["AdPreview"], "primary_media"> & { primary_media: MediaAsset | null };
export type ProductPreview = Omit<Schemas["ProductPreview"], "primary_media"> & { primary_media: MediaAsset | null };
export type Ad = Omit<Schemas["Ad"], "primary_media" | "product"> & { primary_media: MediaAsset | null; product: ProductSummary };
export type Product = Omit<Schemas["Product"], "primary_media" | "related_ads" | "shop"> & { primary_media: MediaAsset | null; related_ads: AdPreview[]; shop: ShopSummary };
export type Shop = Omit<Schemas["Shop"], "related_products" | "related_ads"> & { related_products: ProductPreview[]; related_ads: AdPreview[] };
export type CatalogRecord = Ad | Product | Shop;
export type HomeData = Omit<Schemas["HomeResponse"], "featured_ads" | "featured_products" | "featured_shops"> & { featured_ads: Ad[]; featured_products: Product[]; featured_shops: Shop[] };
export type OverviewData = Schemas["ReportResponse"];
export type PaginatedCatalog<T extends CatalogRecord = CatalogRecord> = {
  count: number; next?: string | null; previous?: string | null; results: T[]; source_kind: "demo"; label: string;
};

const provenance = {
  source_kind: z.literal("demo"), source_reference: z.string().optional(),
  observed_on: z.string().nullable().optional(), imported_at: z.string().optional(),
};
const numberOrNull = z.number().finite().nullable().optional();
const decimalOrNull = z.string().regex(/^-?\d+(?:\.\d+)?$/).nullable().optional();
const categorySchema = z.object({ slug: z.string(), label: z.string() });
const countrySchema = z.object({ code: z.string(), label: z.string(), flag: z.string().optional() });
const trendSchema = z.array(z.object({ index: z.number().int().nonnegative(), value: z.number().finite() }));
const mediaSchema: z.ZodType<MediaAsset> = z.object({
  key: z.string(), path: z.string().regex(/^\/demo-assets\/[a-zA-Z0-9._/-]+$/),
  source_width: numberOrNull, source_height: numberOrNull, crop_x: numberOrNull, crop_y: numberOrNull,
  crop_width: numberOrNull, crop_height: numberOrNull, media_kind: z.enum(["image", "video"]).optional(),
  video_url: z.string().nullable().optional(),
});
const shopSummarySchema: z.ZodType<ShopSummary> = z.object({
  id: z.string().uuid(), external_id: z.string(), name: z.string(), domain: z.string(), initial: z.string().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), category: categorySchema, country: countrySchema,
  created_on: z.string().nullable().optional(), ...provenance,
});
const productSummarySchema: z.ZodType<ProductSummary> = z.object({
  id: z.string().uuid(), external_id: z.string(), name: z.string(), english_name: z.string().optional(),
  shop: shopSummarySchema, primary_media: mediaSchema.nullable(), ...provenance,
});
const metricBase = {
  id: z.number().int(), source_kind: z.literal("demo"), source_reference: z.string(),
  observed_on: z.string().nullable().optional(), imported_at: z.string().optional(),
  value_kind: z.literal("illustrative").optional(), currency: z.string().optional(),
};
const adMetricsSchema: z.ZodType<Schemas["AdMetrics"]> = z.object({
  ...metricBase, ad: z.string().uuid(), trend: trendSchema, active_days: numberOrNull,
  reach_count: numberOrNull, likes_count: numberOrNull, spend_amount: decimalOrNull,
  roas_ratio: decimalOrNull, ctr_percent: decimalOrNull, variant_count: numberOrNull,
});
const productMetricsSchema: z.ZodType<Schemas["ProductMetrics"]> = z.object({
  ...metricBase, product: z.string().uuid(), price_amount: decimalOrNull, active_ads_count: numberOrNull, growth_percent: decimalOrNull,
});
const shopMetricsSchema: z.ZodType<Schemas["ShopMetrics"]> = z.object({
  ...metricBase, shop: z.string().uuid(), trend: trendSchema, daily_revenue_estimate_amount: decimalOrNull,
  monthly_visits_count: numberOrNull, growth_30d_percent: decimalOrNull, active_ads_count: numberOrNull,
  total_ads_count: numberOrNull, reported_products_count: numberOrNull,
});
const adPreviewSchema: z.ZodType<AdPreview> = z.object({
  id: z.string().uuid(), title: z.string(), format: z.enum(["image", "video"]), primary_media: mediaSchema.nullable(), source_kind: z.literal("demo").optional(),
});
const productPreviewSchema: z.ZodType<ProductPreview> = z.object({
  id: z.string().uuid(), name: z.string(), primary_media: mediaSchema.nullable(), source_kind: z.literal("demo").optional(),
});
const adSchema: z.ZodType<Ad> = z.object({
  id: z.string().uuid(), external_id: z.string(), title: z.string(), copy: z.string().optional(),
  product: productSummarySchema, shop: shopSummarySchema, primary_media: mediaSchema.nullable(), category: categorySchema,
  country: countrySchema, platform: z.enum(["meta", "tiktok", "youtube"]), format: z.enum(["image", "video"]),
  tags: z.array(z.object({ slug: z.string(), label: z.string() })), latest_metrics: adMetricsSchema.nullable(), ...provenance,
});
const productSchema: z.ZodType<Product> = z.object({
  id: z.string().uuid(), external_id: z.string(), name: z.string(), english_name: z.string().optional(),
  shop: shopSummarySchema, primary_media: mediaSchema.nullable(), description: z.string().optional(),
  published_on: z.string().nullable().optional(), category: categorySchema, latest_metrics: productMetricsSchema.nullable(),
  related_ads: z.array(adPreviewSchema), actual_ads_count: z.number().int().nonnegative(), ...provenance,
});
const shopSchema: z.ZodType<Shop> = z.object({
  id: z.string().uuid(), external_id: z.string(), name: z.string(), domain: z.string(), initial: z.string().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), category: categorySchema, country: countrySchema,
  created_on: z.string().nullable().optional(), latest_metrics: shopMetricsSchema.nullable(),
  gallery: z.array(z.object({ position: z.number().int().nonnegative(), media: mediaSchema })),
  related_products: z.array(productPreviewSchema), related_ads: z.array(adPreviewSchema),
  actual_products_count: z.number().int().nonnegative(), actual_ads_count: z.number().int().nonnegative(), ...provenance,
});
const countsSchema = z.object({ ads: z.number().int().nonnegative(), products: z.number().int().nonnegative(), shops: z.number().int().nonnegative() });
const homeSchema: z.ZodType<HomeData> = z.object({
  source_kind: z.literal("demo"), label: z.string(), selection_index: z.number().int().min(0).max(9),
  available_record_counts: countsSchema, featured_ads: z.array(adSchema), featured_products: z.array(productSchema), featured_shops: z.array(shopSchema),
});
const overviewSchema: z.ZodType<OverviewData> = z.object({
  source_kind: z.literal("demo"), label: z.string(), focus: z.string(), period_days_requested: z.number().int(),
  period_filter_applied: z.literal(false), period_notice: z.string(), available_record_counts: countsSchema,
  metrics: z.array(z.object({ key: z.string(), value: z.string().nullable(), unit: z.string(), aggregation: z.string(), value_kind: z.literal("illustrative") })),
  platform_distribution: z.array(z.object({ platform: z.string(), count: z.number().int().nonnegative() })),
  distribution_basis: z.string(), trend_basis: z.string(), trend_points: trendSchema,
});

export class CatalogAPIError extends Error {
  constructor(public status: number) { super("Catalog request failed."); }
}
async function get(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`/api/v1/${path}`, { signal, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new CatalogAPIError(response.status);
  return response.json();
}
function pageSchema<T extends CatalogRecord>(record: z.ZodType<T>): z.ZodType<PaginatedCatalog<T>> {
  return z.object({
    count: z.number().int().nonnegative(), next: z.string().nullable().optional(), previous: z.string().nullable().optional(),
    source_kind: z.literal("demo"), label: z.string(), results: z.array(record),
  });
}
export const fetchHome = async (selectionIndex = 0, signal?: AbortSignal): Promise<HomeData> => homeSchema.parse(await get(`home/?selection_index=${selectionIndex}`, signal));
export const fetchOverview = async (signal?: AbortSignal): Promise<OverviewData> => overviewSchema.parse(await get("reports/overview/?focus=ads", signal));
export const fetchGrowingShops = async (signal?: AbortSignal): Promise<PaginatedCatalog<Shop>> => pageSchema(shopSchema).parse(await get("shops/?ordering=-growth&page_size=3", signal));

export async function fetchCatalog(kind: CatalogKind, params: { search?: string; page?: number; page_size?: number } = {}, signal?: AbortSignal): Promise<PaginatedCatalog> {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  query.set("page", String(params.page ?? 1));
  query.set("page_size", String(params.page_size ?? 12));
  const result = await get(`${kind}/?${query}`, signal);
  if (kind === "ads") return pageSchema(adSchema).parse(result);
  if (kind === "products") return pageSchema(productSchema).parse(result);
  return pageSchema(shopSchema).parse(result);
}
export async function fetchDetail(kind: CatalogKind, id: string, signal?: AbortSignal): Promise<CatalogRecord> {
  const result = await get(`${kind}/${encodeURIComponent(id)}/`, signal);
  if (kind === "ads") return adSchema.parse(result);
  if (kind === "products") return productSchema.parse(result);
  return shopSchema.parse(result);
}
