/**
 * لایهٔ نازکِ فراخوانی مدل زبانی برای OptiBid.
 * - کلید فقط سمت سرور (env یا تنظیمات ادمین) خوانده می‌شود.
 * - همیشه timeout دارد و در خطا null برمی‌گرداند تا مسیرهای اصلی سایت هرگز نخوابند.
 * - خروجی فقط JSON قابل‌اعتبارسنجی پذیرفته می‌شود (بدون متن آزاد).
 */

export type AiConfig = {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
};

export function getAiConfig(overrides?: Partial<AiConfig>): AiConfig {
  const env = typeof process !== "undefined" ? process.env : ({} as NodeJS.ProcessEnv);
  return {
    enabled: overrides?.enabled ?? env.OPTIBID_AI_ENABLED !== "0",
    baseUrl:
      overrides?.baseUrl ||
      env.OPTIBID_AI_BASE_URL ||
      "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey: overrides?.apiKey || env.OPTIBID_AI_API_KEY || env.OPENAI_API_KEY || "",
    model: overrides?.model || env.OPTIBID_AI_MODEL || "gemini-2.0-flash",
  };
}

export function aiAvailable(config = getAiConfig()) {
  return Boolean(config.enabled && config.apiKey);
}

type AskJsonOptions = {
  system: string;
  user: string;
  timeoutMs?: number;
  maxTokens?: number;
};

/** یک درخواست JSON-mode با سقف زمانی ۱۲ ثانیه. */
export async function askAiJson<T>(options: AskJsonOptions): Promise<T | null> {
  const config = getAiConfig();
  if (!aiAvailable(config)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: options.maxTokens ?? 600,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: options.system },
          { role: "user", content: options.user },
        ],
      }),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) return null;
    const cleaned = content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
