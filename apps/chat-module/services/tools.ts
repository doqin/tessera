import type { ToolCall } from "@tessera/integration-store";

/**
 * Tool của PoC (specs/002-chat-module/spec.md §9): gọi API công khai không cần key, chạy ngay
 * trong trình duyệt (các API này đều bật CORS). Lỗi không throw mà trả `result: { error }` để
 * Dashboard vẫn hiển thị được tool call.
 */
export const TOOL_TIMEOUT_MS = 5_000;

export interface ExecuteToolOptions {
  signal?: AbortSignal;
  /** Thời gian chờ tối đa cho mỗi request của tool (ms). */
  timeoutMs?: number;
}

type FetchOptions = { signal?: AbortSignal; timeoutMs: number };
type Params = Record<string, unknown>;

class ToolError extends Error {}

async function fetchJson(url: string, { signal, timeoutMs }: FetchOptions): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(url, { signal: combined });
  } catch (error) {
    if (timeout.aborted) throw new ToolError(`Tool hết thời gian chờ sau ${timeoutMs / 1000}s.`);
    throw error;
  }
  if (!response.ok) throw new ToolError(`Dịch vụ ngoài lỗi (${response.status}).`);
  return response.json();
}

const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

const str = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;

function requiredStr(value: unknown, label: string): string {
  const text = str(value, "");
  if (!text) throw new ToolError(`Thiếu ${label}.`);
  return text;
}

function currencyCode(value: unknown, label: string): string {
  const code = str(value, "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(code))
    throw new ToolError(`${label} phải là mã tiền tệ 3 chữ cái (vd. USD).`);
  return code;
}

// WMO weather codes → mô tả tiếng Việt (nhóm gần đúng).
function describeWeather(code: number): string {
  if (code === 0) return "Trời quang";
  if (code <= 2) return "Ít mây";
  if (code === 3) return "Nhiều mây";
  if (code <= 48) return "Sương mù";
  if (code <= 57) return "Mưa phùn";
  if (code <= 67) return "Mưa";
  if (code <= 77) return "Tuyết";
  if (code <= 82) return "Mưa rào";
  if (code <= 86) return "Mưa tuyết";
  return "Giông bão";
}

const stripHtml = (html: string): string =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function definition(
  name: string,
  description: string,
  properties: Record<string, { type: "string" | "number"; description: string }>,
  required: string[],
) {
  return {
    type: "function" as const,
    function: { name, description, parameters: { type: "object" as const, properties, required } },
  };
}

interface Tool {
  definition: ReturnType<typeof definition>;
  run: (params: Params, options: FetchOptions) => Promise<unknown>;
}

const TOOLS: Record<string, Tool> = {
  get_weather: {
    definition: definition(
      "get_weather",
      "Lấy thời tiết hiện tại của một thành phố (Open-Meteo).",
      { city: { type: "string", description: "Tên thành phố, ví dụ Hà Nội" } },
      ["city"],
    ),
    run: async (params, options) => {
      const city = str(params.city, "Hà Nội");
      const geo = (await fetchJson(
        `https://geocoding-api.open-meteo.com/v1/search?${query({ name: city, count: "1", language: "vi" })}`,
        options,
      )) as { results?: { name: string; latitude: number; longitude: number }[] };
      const place = geo.results?.[0];
      if (!place) throw new ToolError(`Không tìm thấy thành phố "${city}".`);
      const forecast = (await fetchJson(
        `https://api.open-meteo.com/v1/forecast?${query({
          latitude: String(place.latitude),
          longitude: String(place.longitude),
          current: "temperature_2m,weather_code",
        })}`,
        options,
      )) as { current: { temperature_2m: number; weather_code: number } };
      return {
        city: place.name,
        temperatureC: forecast.current.temperature_2m,
        condition: describeWeather(forecast.current.weather_code),
      };
    },
  },
  search_wikipedia: {
    definition: definition(
      "search_wikipedia",
      "Tìm bài viết trên Wikipedia tiếng Việt theo từ khoá.",
      { query: { type: "string", description: "Từ khoá tìm kiếm" } },
      ["query"],
    ),
    run: async (params, options) => {
      const keyword = requiredStr(params.query, "từ khoá tìm kiếm");
      const data = (await fetchJson(
        `https://vi.wikipedia.org/w/api.php?${query({
          action: "query",
          list: "search",
          srsearch: keyword,
          srlimit: "5",
          format: "json",
          origin: "*",
        })}`,
        options,
      )) as { query?: { search?: { title: string; snippet: string }[] } };
      return (data.query?.search ?? []).map((hit) => ({
        title: hit.title,
        snippet: stripHtml(hit.snippet),
      }));
    },
  },
  get_exchange_rate: {
    definition: definition(
      "get_exchange_rate",
      "Quy đổi tiền tệ theo tỷ giá mới nhất (open.er-api.com).",
      {
        from: { type: "string", description: "Mã tiền tệ nguồn, ví dụ USD" },
        to: { type: "string", description: "Mã tiền tệ đích, ví dụ VND" },
        amount: { type: "number", description: "Số tiền cần quy đổi (mặc định 1)" },
      },
      ["from", "to"],
    ),
    run: async (params, options) => {
      const from = currencyCode(params.from, "from");
      const to = currencyCode(params.to, "to");
      const amount =
        typeof params.amount === "number" && Number.isFinite(params.amount) ? params.amount : 1;
      const data = (await fetchJson(`https://open.er-api.com/v6/latest/${from}`, options)) as {
        result?: string;
        time_last_update_utc?: string;
        rates?: Record<string, number>;
      };
      const rate = data.result === "success" ? data.rates?.[to] : undefined;
      if (rate === undefined) throw new ToolError(`Không có tỷ giá ${from} → ${to}.`);
      return {
        from,
        to,
        rate,
        amount,
        converted: Math.round(rate * amount * 100) / 100,
        updatedAt: data.time_last_update_utc,
      };
    },
  },
  get_crypto_price: {
    definition: definition(
      "get_crypto_price",
      "Lấy giá hiện tại của một đồng tiền mã hoá (CoinGecko).",
      {
        coin: { type: "string", description: "CoinGecko id viết thường, ví dụ bitcoin, ethereum" },
        currency: { type: "string", description: "Mã tiền tệ quy đổi, ví dụ usd (mặc định usd)" },
      },
      ["coin"],
    ),
    run: async (params, options) => {
      const coin = requiredStr(params.coin, "tên coin").toLowerCase();
      const currency = str(params.currency, "usd").toLowerCase();
      const data = (await fetchJson(
        `https://api.coingecko.com/api/v3/simple/price?${query({
          ids: coin,
          vs_currencies: currency,
          include_24hr_change: "true",
        })}`,
        options,
      )) as Record<string, Record<string, number> | undefined>;
      const price = data[coin]?.[currency];
      if (price === undefined) throw new ToolError(`Không có giá cho "${coin}" theo ${currency}.`);
      const change = data[coin]?.[`${currency}_24h_change`];
      return {
        coin,
        currency,
        price,
        change24hPercent: change === undefined ? undefined : Math.round(change * 100) / 100,
      };
    },
  },
  define_word: {
    definition: definition(
      "define_word",
      "Tra nghĩa một từ tiếng Anh (dictionaryapi.dev).",
      { word: { type: "string", description: "Từ tiếng Anh cần tra, ví dụ hello" } },
      ["word"],
    ),
    run: async (params, options) => {
      const word = requiredStr(params.word, "từ cần tra");
      const data = (await fetchJson(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
        options,
      )) as {
        word: string;
        phonetic?: string;
        meanings: { partOfSpeech: string; definitions: { definition: string }[] }[];
      }[];
      const entry = data[0];
      if (!entry) throw new ToolError(`Không tìm thấy từ "${word}".`);
      return {
        word: entry.word,
        phonetic: entry.phonetic,
        meanings: entry.meanings.slice(0, 3).map((m) => ({
          partOfSpeech: m.partOfSpeech,
          definition: m.definitions[0]?.definition ?? "",
        })),
      };
    },
  },
};

export const TOOL_DEFINITIONS = Object.values(TOOLS).map((tool) => tool.definition);

export function isKnownTool(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOLS, name);
}

/**
 * Chạy tool thật; trả `undefined` nếu tool không tồn tại. Lỗi (mạng, timeout, không tìm thấy)
 * → `result: { error }`. Người gọi chủ động huỷ (`signal`) thì throw lại.
 */
export async function executeTool(
  name: string,
  params: Params,
  { signal, timeoutMs = TOOL_TIMEOUT_MS }: ExecuteToolOptions = {},
): Promise<Pick<ToolCall, "result"> | undefined> {
  const tool = isKnownTool(name) ? TOOLS[name] : undefined;
  if (!tool) return undefined;
  try {
    return { result: await tool.run(params, { signal, timeoutMs }) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      result: { error: error instanceof Error ? error.message : "Tool lỗi không xác định." },
    };
  }
}
