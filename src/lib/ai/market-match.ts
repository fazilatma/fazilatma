/**
 * انتخاب هوشمند «کدام نامزد بازار همان کالای ما است؟»
 * فقط وقتی صدا زده می‌شود که منطق متنی نتوانسته تصمیم بگیرد.
 * خروجی صرفاً ایندکس نامزدهای داده‌شده است؛ مدل هیچ‌وقت قیمت نمی‌سازد.
 */
import { askAiJson, aiAvailable } from "@/lib/ai/client";

export type MarketMatchInput = {
  productTitle: string;
  productSpecs?: Record<string, string>;
  candidates: Array<{ title: string; price: number; source: string }>;
};

export type MarketMatchResult = {
  index: number | null;
  confidence: number;
  reason: string;
  provider: "ai" | "fallback";
};

const SYSTEM = [
  "تو کارشناس تطبیق کالای فروشگاه لپ‌تاپ و قطعات کامپیوتر هستی.",
  "وظیفه: از میان نامزدهای بازار، فقط آن‌هایی را انتخاب کن که دقیقاً همان کالا هستند.",
  "قواعد سخت‌گیرانه:",
  "۱) مدل دقیق (حروف و اعداد مثل 13400F یا T14) باید یکی باشد؛ مدل مشابه کافی نیست.",
  "۲) ظرفیت/حافظه باید یکی باشد (512GB ≠ 1TB).",
  "۳) وضعیت نو و استوک با هم قابل تعویض نیست.",
  "۴) کالای خراب یا «برای تعمیر» هرگز انتخاب نشود.",
  "۵) اگر هیچ‌کدام مطمئن نبود، index را null بده.",
  'خروجی فقط JSON: {"index": number|null, "confidence": 0..1, "reason": "دلیل کوتاه فارسی"}',
].join("\n");

export async function aiMatchMarketCandidate(input: MarketMatchInput): Promise<MarketMatchResult> {
  if (!aiAvailable() || !input.candidates.length) {
    return { index: null, confidence: 0, reason: "", provider: "fallback" };
  }
  const candidateList = input.candidates
    .slice(0, 8)
    .map((candidate, index) => `${index}) ${candidate.title} | ${candidate.price} تومان | ${candidate.source}`)
    .join("\n");
  const specs = Object.entries(input.productSpecs || {})
    .map(([key, value]) => `${key}: ${value}`)
    .join("، ");

  const result = await askAiJson<{ index?: number | null; confidence?: number; reason?: string }>({
    system: SYSTEM,
    user: `کالای فروشگاه: ${input.productTitle}\nمشخصات: ${specs || "—"}\n\nنامزدهای بازار:\n${candidateList}`,
  });

  if (!result || result.index === undefined) {
    return { index: null, confidence: 0, reason: "", provider: "fallback" };
  }
  const index =
    typeof result.index === "number" && result.index >= 0 && result.index < Math.min(8, input.candidates.length)
      ? result.index
      : null;
  return {
    index,
    confidence: Math.max(0, Math.min(1, Number(result.confidence ?? 0))),
    reason: String(result.reason || "").slice(0, 160),
    provider: "ai",
  };
}
