import type { JsonStoreProduct } from "@/lib/json-store";
import { aiMatchMarketCandidate } from "@/lib/ai/market-match";
import { appendStorePriceHistory } from "@/lib/store-price-history";
import { ensureProductUsage } from "@/lib/store-product-usage";
import { fetchMarketText } from "@/lib/market-fetch";
import { marketVariantMatches, preferSameMemoryGeneration } from "@/lib/store-product-live";
import {
  applyStorePriceFormula,
  normalizeStorePriceMultiplier,
  storedProductPriceMultiplier,
} from "@/lib/store-pricing";

export type PriceReferenceKey = "torob" | "digikala" | "instagram" | "telegram" | "google";

export type PriceCandidate = {
  source: PriceReferenceKey;
  title: string;
  price: number;
  url: string;
  score: number;
};

export type ProductPriceRefreshResult = {
  productId: string;
  slug: string;
  title: string;
  oldPrice: number;
  newPrice?: number;
  source?: PriceReferenceKey;
  sourceUrl?: string;
  candidateTitle?: string;
  status: "updated" | "unchanged" | "not-found" | "failed";
  message: string;
};

const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
const arabicDigits = "٠١٢٣٤٥٦٧٨٩";

const referenceHosts: Record<PriceReferenceKey, string[]> = {
  torob: ["torob.com"],
  digikala: ["digikala.com"],
  instagram: ["instagram.com", "cdninstagram.com"],
  telegram: ["t.me", "telegram.me", "telegram.org"],
  google: ["google.com", "googleusercontent.com"],
};

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function stripTags(value: string) {
  return decodeHtml(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function toEnglishDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String(persianDigits.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)));
}

function numberFromText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const normalized = toEnglishDigits(String(value || ""));
  const cleaned = normalized.replace(/[^0-9.]/g, "");
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : 0;
}

function normalizePriceToToman(rawPrice: unknown, currency?: string) {
  let price = numberFromText(rawPrice);
  const normalizedCurrency = String(currency || "").toUpperCase();
  if (!price) return 0;
  const isRial = normalizedCurrency === "IRR" || normalizedCurrency === "RIAL" || normalizedCurrency === "ریال";
  const isToman = normalizedCurrency === "IRT" || normalizedCurrency === "TOMAN" || normalizedCurrency === "تومان" || normalizedCurrency === "تومن";
  if (isRial) price = price / 10;
  if (!isRial && !isToman && price >= 250_000_000) price = price / 10;
  return Math.round(price);
}

function normalizeText(value: string) {
  return toEnglishDigits(value)
    .toLowerCase()
    .replace(/[\u200c\s]+/g, " ")
    .replace(/[^a-z0-9آ-ی ]+/g, " ")
    .trim();
}

function tokens(value: string) {
  return normalizeText(value)
    .split(/\s+/)
    .filter(
      (token) =>
        token.length >= 2 &&
        ![
          "لپ",
          "تاپ",
          "لپتاپ",
          "لپ‌تاپ",
          "خرید",
          "قیمت",
          "مدل",
          "فروش",
          "کالا",
          "laptop",
          "notebook",
          "gb",
          "ram",
          "ssd",
          "core",
          "inch",
        ].includes(token),
    );
}

function exactModelText(value: string) {
  return toEnglishDigits(value)
    .toLowerCase()
    .replace(/\b(rtx|gtx|rx)\s*-?\s*(\d{3,4})\b/g, "$1$2")
    .replace(/\b(?:core\s*)?(i[3579])\s*-?\s*(\d{4,5}[a-z]{0,3})\b/g, "$1-$2")
    .replace(/\b(ryzen\s*[3579])\s*-?\s*(\d{4}[a-z0-9]*)\b/g, (_, family, model) => `${String(family).replace(/\s+/g, "")}-${model}`)
    .replace(/[^a-z0-9آ-ی.+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function exactModelTokens(value: string) {
  return exactModelText(value)
    .split(" ")
    .filter((token) => /[a-z]/.test(token) && /\d/.test(token) && token.length >= 4)
    .filter((token) => !/^(?:ddr\d|gddr\d|sata\d*|pcie\d*|usb\d*|lga\d+|am\d+|\d+(?:gb|tb|w|mhz|rpm))$/.test(token))
    .slice(0, 5);
}

function packageKind(value: string) {
  const text = exactModelText(value);
  if (/\btray\b|بدون جعبه/.test(text)) return "tray";
  if (/\bbox\b|با جعبه/.test(text)) return "box";
  return "";
}

function candidateMatchesExactModel(product: JsonStoreProduct, candidateTitle: string) {
  const requiredModels = exactModelTokens(`${product.title} ${product.specs?.مدل || ""}`);
  if (requiredModels.length) {
    const candidateText = exactModelText(candidateTitle);
    if (!requiredModels.every((model) => candidateText.includes(model))) return false;
  }
  const requiredPackage = packageKind(`${product.title} ${product.specs?.["نوع پکیج پردازنده"] || ""}`);
  const candidatePackage = packageKind(candidateTitle);
  return !requiredPackage || !candidatePackage || requiredPackage === candidatePackage;
}

function candidateScore(product: JsonStoreProduct, title: string) {
  const productTokens = new Set(tokens(`${product.brand} ${product.title} ${Object.values(product.specs || {}).join(" ")}`));
  const titleTokens = tokens(title);
  let score = 0;
  for (const token of titleTokens) {
    if (productTokens.has(token)) score += /\d/.test(token) ? 2 : 1;
  }
  if (title.toLowerCase().includes(product.brand.toLowerCase())) score += 4;
  return score;
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (Array.isArray(value)) {
      const nested = firstText(...value);
      if (nested) return nested;
      continue;
    }
    if (typeof value === "object" && value) {
      const record = value as Record<string, unknown>;
      const nested = firstText(record.name, record.title, record.value, record.url);
      if (nested) return nested;
      continue;
    }
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return "";
}

function flattenJson(value: unknown): any[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(flattenJson);
  if (typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return [record, ...Object.values(record).flatMap(flattenJson)];
}

function parseJsonLoose(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(decodeHtml(raw).replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return null;
    }
  }
}

function absoluteUrl(value: string, baseUrl: string) {
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return baseUrl;
  }
}

async function fetchText(url: string, accept?: string) {
  const { text } = await fetchMarketText(url, accept);
  return text;
}

function extractJsonLdObjects(html: string) {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  return scripts.flatMap((match) => flattenJson(parseJsonLoose(match[1] || "")));
}

function extractTitle(html: string) {
  return stripTags(
    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
      "",
  );
}

function candidatesFromJson(value: unknown, source: PriceReferenceKey, baseUrl: string) {
  const candidates: Omit<PriceCandidate, "score">[] = [];
  for (const record of flattenJson(value)) {
    const torobTitle = [firstText(record.name1), firstText(record.name2)].filter(Boolean).join(" ");
    const title = source === "torob" && torobTitle
      ? torobTitle
      : firstText(
          record.title_fa,
          record.title_en,
          record.title,
          record.name,
          record.product_title,
          record.fa_title,
        );
    const priceRaw = firstText(
      record.price,
      record.selling_price,
      record.rrp_price,
      record.lowPrice,
      record.highPrice,
      record?.default_variant?.price?.selling_price,
      record?.default_variant?.price?.rrp_price,
      record?.price?.selling_price,
      record?.price?.rrp_price,
      record?.offers?.price,
      record?.offers?.lowPrice,
      record?.offers?.highPrice,
    );
    const currency = firstText(
      record.priceCurrency,
      record?.offers?.priceCurrency,
      record?.default_variant?.price?.currency,
    );
    const price = normalizePriceToToman(
      priceRaw,
      currency || (source === "digikala" ? "IRR" : source === "torob" ? "IRT" : undefined),
    );
    if (!title || price < 100_000 || price > 10_000_000_000) continue;
    const url = firstText(
      record.web_client_absolute_url,
      record.url,
      record.web_url,
      record.absolute_url,
      record?.url?.uri,
    );
    candidates.push({
      source,
      title,
      price,
      url: url ? absoluteUrl(url, baseUrl) : baseUrl,
    });
  }
  return candidates;
}

function priceValuesFromText(text: string) {
  const values = new Set<number>();
  const explicitTomanPatterns = [
    /([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬\s]{4,})\s*(?:تومان|تومن|IRT)/gi,
    /(?:تومان|تومن|IRT)\s*([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬\s]{4,})/gi,
  ];
  const explicitRialPatterns = [
    /([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬\s]{4,})\s*(?:ریال|IRR)/gi,
    /(?:ریال|IRR)\s*([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬\s]{4,})/gi,
  ];
  for (const pattern of explicitTomanPatterns) {
    for (const match of text.matchAll(pattern)) {
      const price = normalizePriceToToman(match[1], "IRT");
      if (price >= 100_000 && price <= 10_000_000_000) values.add(price);
    }
  }
  for (const pattern of explicitRialPatterns) {
    for (const match of text.matchAll(pattern)) {
      const price = normalizePriceToToman(match[1], "IRR");
      if (price >= 100_000 && price <= 10_000_000_000) values.add(price);
    }
  }
  for (const match of text.matchAll(/"price"\s*:\s*"?([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬\s]{4,})"?/gi)) {
    const price = normalizePriceToToman(match[1]);
    if (price >= 100_000 && price <= 10_000_000_000) values.add(price);
  }
  return [...values].sort((a, b) => a - b);
}

function torobPageLowestPrice(text: string) {
  const patterns = [
    /تمام\s+ایران[\s\S]{0,160}?از\s+([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬٫\s]{4,})\s*تومان/i,
    /خرید\s+اینترنتی[\s\S]{0,160}?از\s+([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬٫\s]{4,})\s*تومان/i,
    /ارزان[‌\s-]*ترین[\s\S]{0,140}?([\d۰-۹٠-٩][\d۰-۹٠-٩,.٬٫\s]{4,})\s*تومان/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern)?.[1];
    const price = normalizePriceToToman(match, "IRT");
    if (price >= 100_000 && price <= 10_000_000_000) return price;
  }
  return 0;
}

function candidatesFromHtml(html: string, source: PriceReferenceKey, baseUrl: string) {
  const candidates = candidatesFromJson(extractJsonLdObjects(html), source, baseUrl);
  const title = extractTitle(html);
  const text = stripTags(html);
  const prices = priceValuesFromText(text);
  const preferredPrice = source === "torob" ? torobPageLowestPrice(text) : 0;
  const price = preferredPrice || prices[0];
  if (title && price) candidates.push({ source, title, price, url: baseUrl });
  return candidates;
}

function googleResultUrl(value: string) {
  const decoded = decodeHtml(value || "");
  try {
    const candidate = new URL(decoded, "https://www.google.com/");
    const redirected = candidate.pathname === "/url" ? candidate.searchParams.get("q") || "" : candidate.toString();
    const url = new URL(redirected);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function candidatesFromGoogleSearch(
  html: string,
  source: "google" | "instagram" | "telegram",
  searchUrl: string,
) {
  const candidates: Omit<PriceCandidate, "score">[] = [];
  const resultPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>[\s\S]*?(?=<h3|<a\b[^>]*href=|$)/gi;
  for (const match of html.matchAll(resultPattern)) {
    const url = googleResultUrl(match[1]);
    if (!url) continue;
    const block = stripTags(match[0]).slice(0, 1200);
    const title = stripTags(match[2] || "");
    const prices = priceValuesFromText(block);
    if (!title || !prices[0]) continue;
    candidates.push({ source, title, price: prices[0], url });
  }

  // Some Google layouts do not expose result cards in stable HTML. Keep a page-level
  // fallback, but retain the product query as its title so strict token scoring applies.
  if (!candidates.length) {
    const text = stripTags(html);
    const prices = priceValuesFromText(text);
    const query = new URL(searchUrl).searchParams.get("q") || "";
    if (prices[0] && query) candidates.push({ source, title: query.replace(/site:\S+/gi, " ").replace(/\s+/g, " ").trim(), price: prices[0], url: searchUrl });
  }
  return candidates;
}

async function directSourceCandidates(product: JsonStoreProduct, source: PriceReferenceKey) {
  // هم «لینک مرجع» کالا و هم «لینک مبدأ» آن بررسی می‌شود تا اگر کاربر قیمت را
  // در یکی از این دو ثبت کرده باشد، همان قیمت (و کمترین بین منابع) مرجع شود.
  const urls = [product.externalSourceUrl, product.sourceLink]
    .map((value) => String(value || "").trim())
    .filter((value, index, items) => value && items.indexOf(value) === index);
  const results: Omit<PriceCandidate, "score">[] = [];
  for (const url of urls) {
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    if (!referenceHosts[source].some((item) => host.includes(item))) continue;
    try {
      const html = await fetchText(url);
      results.push(...candidatesFromHtml(html, source, url));
    } catch {
      // منبع بعدی امتحان شود.
    }
  }
  return results;
}

async function digikalaCandidates(product: JsonStoreProduct) {
  const query = encodeURIComponent(product.title);
  const url = `https://api.digikala.com/v1/search/?q=${query}`;
  const raw = await fetchText(url, "application/json,text/plain,*/*");
  return candidatesFromJson(parseJsonLoose(raw), "digikala", "https://www.digikala.com/");
}

async function torobCandidates(product: JsonStoreProduct) {
  const query = encodeURIComponent(product.title);
  const urls = [
    `https://api.torob.com/v4/base-product/search/?page=0&sort=popularity&size=20&q=${query}`,
    `https://torob.com/search/?query=${query}`,
  ];
  const all: Omit<PriceCandidate, "score">[] = [];
  for (const url of urls) {
    try {
      const raw = await fetchText(url);
      const json = parseJsonLoose(raw);
      all.push(...(json ? candidatesFromJson(json, "torob", "https://torob.com/") : candidatesFromHtml(raw, "torob", url)));
    } catch {
      // منبع بعدی امتحان شود.
    }
  }
  return all;
}

async function googleSearchCandidates(
  product: JsonStoreProduct,
  source: "google" | "instagram" | "telegram",
  siteFilter = "",
) {
  const queryText = `${siteFilter ? `site:${siteFilter} ` : ""}${product.title} قیمت تومان`;
  const url = `https://www.google.com/search?q=${encodeURIComponent(queryText)}&hl=fa&num=10`;
  const html = await fetchText(url);
  return candidatesFromGoogleSearch(html, source, url);
}

async function googleCandidates(product: JsonStoreProduct) {
  return googleSearchCandidates(product, "google");
}

async function socialCandidates(product: JsonStoreProduct, source: "instagram" | "telegram") {
  const site = source === "instagram" ? "instagram.com" : "t.me";
  return googleSearchCandidates(product, source, site);
}

export function normalizePriceReferences(value: unknown): PriceReferenceKey[] {
  const valid = new Set<PriceReferenceKey>(["torob", "digikala", "instagram", "telegram", "google"]);
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || "").trim())
    .filter((item): item is PriceReferenceKey => valid.has(item as PriceReferenceKey));
}

export async function findProductPriceCandidates(
  product: JsonStoreProduct,
  references: PriceReferenceKey[],
) {
  const selected: PriceReferenceKey[] = references.length ? references : ["torob", "digikala"];
  const errors: string[] = [];
  const rawCandidates: Omit<PriceCandidate, "score">[] = [];

  for (const source of selected) {
    try {
      if (source === "digikala") rawCandidates.push(...(await digikalaCandidates(product)));
      else if (source === "torob") rawCandidates.push(...(await torobCandidates(product)));
      else if (source === "google") rawCandidates.push(...(await googleCandidates(product)));
      else if (source === "instagram" || source === "telegram") rawCandidates.push(...(await socialCandidates(product, source)));
      rawCandidates.push(...(await directSourceCandidates(product, source)));
    } catch (error) {
      errors.push(`${source}: ${error instanceof Error ? error.message : "خطا"}`);
    }
  }

  const productIdentityText = `${product.title} ${product.specs?.مدل || ""} ${product.specs?.ظرفیت || ""}`;
  const sourceRequiresNew = !/استوک|کارکرده|used/i.test(productIdentityText);
  const safeCandidates = rawCandidates.filter((candidate) => {
    if (/خراب|معیوب|اوراق|برای تعمیر|قطعاتی|defective|for\s*parts/i.test(candidate.title)) return false;
    if (sourceRequiresNew && /استوک|کارکرده|used/i.test(candidate.title)) return false;
    return true;
  });
  // برای کالاهایی مثل Hyundai SAPPHIRE 480GB که مدل عدد-حرفی کلاسیک ندارند،
  // تطبیق برند/نام/ظرفیت مشترک با مسیر نمایش زنده استفاده می‌شود.
  const strictVariants = safeCandidates.filter((candidate) =>
    marketVariantMatches(productIdentityText, candidate.title),
  );
  const requiresExactModel = exactModelTokens(productIdentityText).length > 0;
  const candidatePool = preferSameMemoryGeneration(
    productIdentityText,
    strictVariants.length
      ? strictVariants
      : safeCandidates.filter((candidate) => candidateMatchesExactModel(product, candidate.title)),
  );
  const scored = candidatePool
    .map((candidate) => ({ ...candidate, score: candidateScore(product, candidate.title) }))
    .filter((candidate) => strictVariants.length > 0 || candidate.score >= (requiresExactModel ? 3 : 5))
    .sort((a, b) => a.price - b.price || b.score - a.score);
  const unique = [...new Map(
    scored.map((candidate) => [
      `${candidate.source}|${normalizeText(candidate.title)}|${candidate.price}`,
      candidate,
    ]),
  ).values()];

  // اگر منطق متنی هیچ نامزدی را تأیید نکرد، فقط در همین حالت مبهم از هوش مصنوعی
  // کمک می‌گیریم. مدل صرفاً یکی از نامزدهای واقعی را انتخاب می‌کند و هیچ قیمتی نمی‌سازد.
  if (!unique.length && rawCandidates.length) {
    try {
      const ai = await aiMatchMarketCandidate({
        productTitle: product.title,
        productSpecs: product.specs as Record<string, string> | undefined,
        candidates: rawCandidates.slice(0, 8).map((candidate) => ({
          title: candidate.title,
          price: candidate.price,
          source: candidate.source,
        })),
      });
      if (ai.index !== null && ai.confidence >= 0.6) {
        const picked = rawCandidates[ai.index];
        if (picked) {
          unique.push({
            source: picked.source,
            title: picked.title,
            price: picked.price,
            url: picked.url,
            score: 50,
          });
          errors.push(`ai-match: ${ai.reason || "تطبیق هوشمند"}`);
        }
      }
    } catch {
      // خطای هوش مصنوعی هرگز مسیر قیمت را متوقف نمی‌کند.
    }
  }

  return { candidates: unique, errors };
}

export function chooseBestPriceCandidate(candidates: PriceCandidate[]) {
  if (!candidates.length) return null;
  // نامزدها پیش از این مرحله از نظر مدل، برند، ظرفیت، وضعیت نو/کارکرده و خرابی
  // اعتبارسنجی شده‌اند؛ بنابراین فرمول فروشگاه دقیقاً کمترین قیمت معتبر است.
  const sorted = [...candidates].sort((a, b) => a.price - b.price || b.score - a.score);
  // آگهی‌های «قیمت‌شکن» (کمتر از ۵۵٪ میانهٔ بازار) معمولاً کالای دیگری، اجاره‌ای
  // یا آگهی آزمایشی‌اند؛ مرجع قیمت فروشگاه نباید با آن‌ها پایین بیفتد.
  if (sorted.length >= 3) {
    const prices = sorted.map((candidate) => candidate.price).sort((a, b) => a - b);
    const median = prices[Math.floor(prices.length / 2)];
    const reliable = sorted.filter((candidate) => candidate.price >= median * 0.55);
    if (reliable.length) return reliable[0];
  }
  return sorted[0] || null;
}

export function applyRefreshedPrice(
  product: JsonStoreProduct,
  candidate: PriceCandidate,
  multiplier = 1,
): JsonStoreProduct {
  // ضریبِ خودِ محصول بر ضریب سراسری اولویت دارد؛ وگرنه هر بار به‌روزرسانی قیمت،
  // محصولی که با ضریب لینک مبدأ وارد شده با ضریب دیگری بازقیمت‌گذاری می‌شد و
  // قیمت فروشگاه با فرمول «قیمت مرجع × ضریب» نمی‌خواند.
  const effectiveMultiplier = normalizeStorePriceMultiplier(
    storedProductPriceMultiplier(product, multiplier),
    1,
  );
  const pricedProduct = applyStorePriceFormula(
    product,
    candidate.price,
    effectiveMultiplier,
  );
  const price = pricedProduct.price;
  const checkedAt = new Date().toISOString();
  const refreshedProduct: JsonStoreProduct = {
    ...pricedProduct,
    priceUpdatedAt: checkedAt.slice(0, 10),
    priceHistory: appendStorePriceHistory(product.priceHistory, {
      recordedAt: checkedAt,
      price,
      source: candidate.source,
      sourceUrl: candidate.url,
    }),
    marketReferenceNote: `به‌روزرسانی قیمت از ${candidate.source}: ${candidate.title}`,
    externalSourceUrl: candidate.url || product.externalSourceUrl,
    badges: Array.from(new Set([...(product.badges || []).filter((badge) => badge !== "قیمت ثبت‌شده"), "قیمت به‌روز"])).slice(0, 6),
  };
  // در جریان به‌روزرسانی قیمت هم کاربری خالی محصول پر می‌شود.
  ensureProductUsage(refreshedProduct);
  return refreshedProduct;
}

function toLatinPriceDigits(value: string) {
  return String(value || "")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

/**
 * کمترین قیمت معتبرِ یک لینک مرجع (صفحهٔ محصول ترب/دیجی‌کالا یا هر فروشگاه دیگر).
 *
 * اگر ساختار صفحه شناخته‌شده باشد از همان استخراج همیشگی استفاده می‌شود؛ وگرنه
 * عددهای «تومان» صفحه خوانده و پس از حذف قیمت‌های غیرواقعی، کمترین آن‌ها
 * برگردانده می‌شود. این تابع همان چیزی است که دکمهٔ «اعمال قیمت لینک» صدا می‌زند.
 */
export async function lowestPriceFromReferenceUrl(url: string) {
  const raw = await fetchText(url);
  const source = referenceHosts.torob.some((host) => url.includes(host))
    ? "torob" as PriceReferenceKey
    : referenceHosts.digikala.some((host) => url.includes(host))
      ? "digikala" as PriceReferenceKey
      : "google" as PriceReferenceKey;
  const json = parseJsonLoose(raw);
  const structured = [
    ...(json ? candidatesFromJson(json, source, url) : []),
    ...candidatesFromHtml(raw, source, url),
  ].filter((candidate) => candidate.price >= 100_000);

  const scanned: number[] = [];
  if (!structured.length) {
    const text = toLatinPriceDigits(raw.replace(/<[^>]+>/g, " "));
    for (const match of text.matchAll(/(\d{1,3}(?:[,٬]\d{3})+|\d{6,12})(?:\s*(?:تومان|ریال))?/g)) {
      const price = Number(String(match[1]).replace(/[,٬]/g, ""));
      if (Number.isFinite(price) && price >= 100_000 && price <= 5_000_000_000) scanned.push(price);
    }
  }

  const prices = structured.length ? structured.map((candidate) => candidate.price) : scanned;
  if (!prices.length) return { price: 0, candidates: structured, scannedCount: scanned.length };

  const sorted = [...prices].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const reliable = sorted.filter((price) => price >= median * 0.55);
  return {
    price: reliable[0] || sorted[0],
    candidates: structured,
    scannedCount: scanned.length,
  };
}
