import type { ToolCall } from "@tessera/integration-store";
import type { Message } from "../types/chat";
import type { HistoryEntry } from "./contextWindow";
import {
  MAX_CALLS_PER_ROUND,
  MAX_TOOL_ROUNDS,
  serializeToolResult,
  type ToolRound,
  type ToolRoundCall,
} from "./toolRounds";
import { executeTool } from "./tools";

export interface ChatServiceResponse {
  message: Message;
  toolCall?: ToolCall;
}

export interface SendPromptOptions {
  /** Các lượt trước của phiên (cửa sổ ngữ cảnh) gửi kèm để model nhớ hội thoại. */
  history?: HistoryEntry[];
  /** Gọi mỗi khi nhận thêm một đoạn nội dung (streaming). */
  onDelta?: (delta: string) => void;
  /**
   * Gọi khi một bước trung gian kết thúc bằng tool-call đã chạy và model còn được hỏi tiếp
   * (chuỗi phản hồi). Sau đó `onDelta` bắt đầu stream message kế tiếp; message cuối cùng là giá
   * trị `sendPrompt` trả về, không đi qua `onStep`.
   */
  onStep?: (step: ChatServiceResponse) => void;
  signal?: AbortSignal;
  /** Thời gian chờ tối đa không có dữ liệu mới (ms). Mặc định 15s (Clarify §9). */
  timeoutMs?: number;
}

export const REQUEST_TIMEOUT_MS = 15_000;

/** Lỗi do hết thời gian chờ (không nhận được phản hồi/chunk mới trong `timeoutMs`). */
export class ChatTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Chat API không phản hồi sau ${timeoutMs / 1000}s.`);
    this.name = "ChatTimeoutError";
  }
}

// Remote chạy trong trình duyệt của Shell nên URL phải tuyệt đối tới origin của chat-module
// (route handler `app/api/chat/route.ts` giữ GROQ_API_KEY phía server). Đặt khi build/deploy.
const CHAT_API_URL = `${process.env.NEXT_PUBLIC_CHAT_API_URL ?? "http://localhost:3001"}/api/chat`;

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface SseEvent {
  delta: string;
  toolCalls: ToolCallDelta[];
  /** Stream đã kết thúc đúng cách (`[DONE]` hoặc `finish_reason`). */
  finished: boolean;
}

/** Đọc một dòng SSE `data: {...}` của Groq (OpenAI shape). */
function parseSseLine(line: string): SseEvent {
  const none: SseEvent = { delta: "", toolCalls: [], finished: false };
  if (!line.startsWith("data:")) return none;
  const data = line.slice(5).trim();
  if (!data) return none;
  if (data === "[DONE]") return { ...none, finished: true };
  try {
    const json = JSON.parse(data) as {
      choices?: {
        delta?: { content?: string | null; tool_calls?: ToolCallDelta[] };
        finish_reason?: string | null;
      }[];
    };
    const choice = json.choices?.[0];
    return {
      delta: choice?.delta?.content ?? "",
      toolCalls: choice?.delta?.tool_calls ?? [],
      finished: Boolean(choice?.finish_reason),
    };
  } catch {
    return none;
  }
}

interface PendingToolCall {
  id?: string;
  name: string;
  args: string;
}

/** Gom các mảnh `delta.tool_calls` (theo `index`) thành tool-call hoàn chỉnh. */
function accumulateToolCalls(pending: Map<number, PendingToolCall>, deltas: ToolCallDelta[]) {
  deltas.forEach((delta, position) => {
    const index = delta.index ?? position;
    const entry = pending.get(index) ?? { name: "", args: "" };
    entry.id = delta.id ?? entry.id;
    entry.name += delta.function?.name ?? "";
    entry.args += delta.function?.arguments ?? "";
    pending.set(index, entry);
  });
}

/** Câu trả lời đọc được khi model chỉ gọi tool mà không viết text — dựa trên kết quả thật. */
export function describeToolResult(toolCall: ToolCall): string {
  const result = toolCall.result as Record<string, unknown> | undefined;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const city = typeof result.city === "string" ? result.city : undefined;
    const temperatureC = typeof result.temperatureC === "number" ? result.temperatureC : undefined;
    if (city && temperatureC !== undefined) {
      const condition =
        typeof result.condition === "string" ? `, ${result.condition.toLowerCase()}` : "";
      return `${city} hiện ${temperatureC}°C${condition}.`;
    }
  }
  if (result && typeof result === "object" && typeof result.error === "string") {
    // Tên tool đặt trong backtick: MarkdownText sẽ không hiểu `_` trong `get_weather` là in nghiêng.
    return `Tool \`${toolCall.name}\` lỗi: ${result.error}`;
  }
  if (Array.isArray(toolCall.result)) {
    return `Tìm thấy ${toolCall.result.length} kết quả cho "${String(toolCall.params.query ?? "")}".`;
  }
  return `Đã chạy \`${toolCall.name}\`.`;
}

interface ToolRunResult {
  /** Tool-call đã chạy thật (theo thứ tự model gọi). */
  executed: ToolCall[];
  /** Mọi tool-call của vòng, kể cả cái lỗi/lạ (model cần nhận đủ `tool` message cho từng id). */
  calls: ToolRoundCall[];
}

interface ToolOutcome {
  toolCall?: ToolCall;
  call: ToolRoundCall;
}

const errorResult = (message: string) => JSON.stringify({ error: message });

/**
 * Chạy mọi tool-call hợp lệ của một vòng. Tool lạ hoặc `arguments` không phải JSON object → không
 * chạy, không ghi `lastToolCall` (spec §9) nhưng vẫn trả lỗi cho model nếu vòng có tool-call khác.
 */
async function runToolCalls(
  pending: Map<number, PendingToolCall>,
  calledAt: string,
  signal?: AbortSignal,
): Promise<ToolRunResult> {
  const entries = [...pending.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, entry]) => entry)
    .filter((entry) => entry.name)
    .slice(0, MAX_CALLS_PER_ROUND);

  const outcomes = await Promise.all(
    entries.map(async (entry): Promise<ToolOutcome> => {
      const id = entry.id ?? createId();
      let params: unknown;
      try {
        params = JSON.parse(entry.args.trim() || "{}");
      } catch {
        params = undefined;
      }
      if (typeof params !== "object" || params === null || Array.isArray(params)) {
        return {
          call: {
            id,
            name: entry.name,
            arguments: "{}",
            result: errorResult("Đối số không hợp lệ."),
          },
        };
      }
      const executed = await executeTool(entry.name, params as Record<string, unknown>, { signal });
      if (!executed) {
        return {
          call: {
            id,
            name: entry.name,
            arguments: entry.args.trim() || "{}",
            result: errorResult("Tool không tồn tại."),
          },
        };
      }
      return {
        toolCall: {
          id,
          name: entry.name,
          params: params as Record<string, unknown>,
          result: executed.result,
          calledAt,
        },
        call: {
          id,
          name: entry.name,
          arguments: entry.args.trim() || "{}",
          result: serializeToolResult(executed.result),
        },
      };
    }),
  );

  return {
    executed: outcomes.flatMap((outcome) => (outcome.toolCall ? [outcome.toolCall] : [])),
    calls: outcomes.map((outcome) => outcome.call),
  };
}

interface RoundOptions {
  history?: HistoryEntry[];
  toolRounds: ToolRound[];
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
  timeoutMs: number;
}

interface RoundResult {
  content: string;
  interrupted: boolean;
  pending: Map<number, PendingToolCall>;
}

/** Proxy trả `{ error }` (đã lọc, vd. "Groq API lỗi (429).") — ưu tiên hơn mã HTTP trần. */
async function describeApiError(response: Response): Promise<string> {
  const fallback = `Chat API lỗi (${response.status}).`;
  try {
    const { error } = (await response.json()) as { error?: unknown };
    return typeof error === "string" && error ? `${error} (${response.status})` : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Một lượt gọi `/api/chat` và đọc hết stream SSE (một "vòng" của chuỗi phản hồi).
 *
 * Lỗi/timeout (Clarify §9): hết `timeoutMs` không có dữ liệu mới → `ChatTimeoutError`. Nếu lỗi
 * xảy ra khi chưa nhận được nội dung nào thì reject; nếu đã có partial content thì trả
 * `interrupted: true` thay vì mất nội dung đã stream.
 */
async function streamRound(
  promptText: string,
  { history, toolRounds, onDelta, signal, timeoutMs }: RoundOptions,
): Promise<RoundResult> {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const armTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  };
  const onCallerAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", onCallerAbort);

  const toError = (error: unknown): Error =>
    timedOut
      ? new ChatTimeoutError(timeoutMs)
      : error instanceof Error
        ? error
        : new Error("Lỗi không xác định.");

  let content = "";
  let finished = false;
  const pendingToolCalls = new Map<number, PendingToolCall>();
  let failure: Error | undefined;

  try {
    armTimer();
    let response: Response;
    try {
      response = await fetch(CHAT_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: promptText,
          history,
          ...(toolRounds.length ? { toolRounds } : {}),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      throw toError(error);
    }
    if (!response.ok || !response.body) {
      throw new Error(await describeApiError(response));
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const consume = (line: string) => {
      const event = parseSseLine(line.trim());
      if (event.finished) finished = true;
      accumulateToolCalls(pendingToolCalls, event.toolCalls);
      if (!event.delta) return;
      content += event.delta;
      onDelta?.(event.delta);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armTimer();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(consume);
      }
      consume(buffer + decoder.decode());
    } catch (error) {
      failure = toError(error);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }

  // Người gọi chủ động huỷ: không coi là "bị ngắt", để họ tự xử lý.
  if (signal?.aborted) throw failure ?? new Error("Đã huỷ.");

  const interrupted = Boolean(failure) || !finished;
  if (interrupted && !content) {
    throw failure ?? new Error("Chat API đóng kết nối mà không trả nội dung.");
  }
  return { content, interrupted, pending: pendingToolCalls };
}

/**
 * Gửi prompt tới `/api/chat` và đọc phản hồi streaming (SSE) (FR3, AC2). Khi model gọi tool, tool
 * được chạy rồi kết quả được gửi ngược lại để model viết tiếp hoặc gọi tool tiếp (chuỗi phản hồi),
 * tối đa `MAX_TOOL_ROUNDS` vòng; vòng cuối proxy bỏ `tools` nên model phải trả lời bằng text.
 *
 * Trả về message cuối của chuỗi; các message trung gian (kèm tool-call) đi qua `onStep`, còn
 * `onDelta` được gọi theo từng chunk của message đang stream. Một vòng bị ngắt/lỗi giữa chừng thì
 * kết thúc chuỗi: có partial content → message `interrupted`, chưa có → reject.
 */
export async function sendPrompt(
  promptText: string,
  { history, onDelta, onStep, signal, timeoutMs = REQUEST_TIMEOUT_MS }: SendPromptOptions = {},
): Promise<ChatServiceResponse> {
  const toolRounds: ToolRound[] = [];

  for (;;) {
    const round = await streamRound(promptText, {
      history,
      toolRounds,
      onDelta,
      signal,
      timeoutMs,
    });

    const now = new Date().toISOString();
    const run = round.interrupted ? undefined : await runToolCalls(round.pending, now, signal);
    // Store chỉ lưu một `lastToolCall`: nhiều tool-call trong một vòng → lấy cái cuối (spec §9).
    const toolCall = run?.executed.at(-1);
    // Model chỉ gọi tool mà không trả text: tránh bong bóng chat rỗng.
    const text = round.content || (toolCall ? describeToolResult(toolCall) : "");
    const response: ChatServiceResponse = {
      message: {
        id: createId(),
        role: "agent",
        content: text,
        status: round.interrupted ? "interrupted" : "sent",
        createdAt: now,
      },
      toolCall,
    };

    if (!run?.executed.length || toolRounds.length >= MAX_TOOL_ROUNDS) return response;

    onStep?.(response);
    toolRounds.push({ content: round.content, calls: run.calls });
  }
}
