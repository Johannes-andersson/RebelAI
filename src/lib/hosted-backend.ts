import { recommendHardware } from "./hardware-recommendation";
import { canonicalModelTag, models, ollamaModelTags } from "./model-config";
import { searchIntent } from "./search-intent";
import type { Conversation, StoredMessage, SystemInfo } from "./types";
import type { InstalledModel, ModelAvailability, ModelInventory } from "./model-manager";
import { identifiedSources, type WebSearch, type WebSource } from "./web-search";
import { automaticPreferences } from "./generation-config";

const STORAGE_PREFIX = "rebel-ai:hosted:";
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

let installed = false;
let nativeFetch: typeof window.fetch | null = null;

function isHostedStaticOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]";
}

function getOllamaBase(): string {
  try {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}ollama-url`)?.trim();
    if (saved) return saved.replace(/\/+$/, "");
  } catch {
    /* ignore storage errors */
  }
  return DEFAULT_OLLAMA_URL;
}

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    /* ignore quota errors */
  }
}

function detectWebGlRenderer(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl || !("getExtension" in gl)) return null;
    const ext = (gl as WebGLRenderingContext).getExtension("WEBGL_debug_renderer_info");
    if (!ext) return null;
    const renderer = (gl as WebGLRenderingContext).getParameter(ext.UNMASKED_RENDERER_WEBGL);
    return typeof renderer === "string" ? renderer : null;
  } catch {
    return null;
  }
}

function detectBrowserSystemInfo(): SystemInfo {
  const ua = navigator.userAgent;
  const renderer = detectWebGlRenderer() ?? "";
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const os = isMac ? "macOS" : isWindows ? "Windows" : "Linux";
  const platform = isMac ? "darwin" : isWindows ? "win32" : "linux";

  const appleMatch = renderer.match(/Apple\s+(M\d+(?:\s+(?:Pro|Max|Ultra))?)/i);
  const isArm = Boolean(appleMatch) || /arm64|aarch64/i.test(ua);
  const architecture = isArm ? "arm64" : "x64";

  let chip = appleMatch
    ? `Apple ${appleMatch[1]}`
    : isMac && /Apple/i.test(renderer)
      ? "Apple Silicon"
      : `${navigator.hardwareConcurrency || 8}-core CPU`;
  if (!appleMatch && renderer && !/SwiftShader|ANGLE/i.test(renderer)) {
    chip = renderer.replace(/^ANGLE\s*\(([^,]+),\s*/, "").replace(/\)$/, "");
  }

  // Browsers cap navigator.deviceMemory at 8 GB for privacy; Apple Silicon Macs commonly have 16 GB+.
  const reportedMem = (navigator as { deviceMemory?: number }).deviceMemory;
  const memoryGB =
    isMac && isArm && (!reportedMem || reportedMem <= 8) ? 16 : Math.max(8, reportedMem ?? 16);
  const memoryBytes = memoryGB * 2 ** 30;
  const acceleration = isMac
    ? "Apple Metal"
    : "gpu" in navigator
      ? "WebGPU"
      : "CPU (browser estimate)";

  return {
    chip,
    memoryBytes,
    memoryGB,
    platform,
    os,
    architecture,
    acceleration,
    recommendation: recommendHardware(memoryBytes),
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function ollamaCorsError(): Response {
  return jsonResponse(
    {
      error: `Cannot reach local Ollama at ${getOllamaBase()}. Start Ollama on your Mac with CORS enabled: run \`launchctl setenv OLLAMA_ORIGINS "*"\` in Terminal, restart Ollama, and click Refresh.`,
    },
    503,
  );
}

async function fetchOllamaInventory(signal?: AbortSignal | null): Promise<ModelInventory> {
  const base = getOllamaBase();
  let tags: Array<{ name?: string; model?: string; size?: number }> = [];

  try {
    const res = await nativeFetch!(`${base}/api/tags`, { signal: signal ?? null });
    if (res.ok) {
      const payload = (await res.json()) as {
        models?: Array<{ name?: string; model?: string; size?: number }>;
      };
      tags = payload.models ?? [];
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch {
    // Fallback for LM Studio / OpenAI-compatible servers (/v1/models)
    const oaiRes = await nativeFetch!(`${base}/v1/models`, { signal: signal ?? null });
    if (!oaiRes.ok) throw new Error(`Server returned HTTP ${oaiRes.status}`);
    const payload = (await oaiRes.json()) as { data?: Array<{ id?: string }> };
    tags = (payload.data ?? []).map((m) => ({ name: m.id ?? "" }));
  }

  const supportedByCanonical = new Map<string, { id: string; name: string; tag: string }>();
  for (const model of models) {
    const tag = ollamaModelTags[model.id];
    if (tag) {
      supportedByCanonical.set(canonicalModelTag(tag), { id: model.id, name: model.name, tag });
    }
  }

  const installedModels: InstalledModel[] = [];
  const installedCanonical = new Set<string>();
  for (const entry of tags) {
    const rawTag = (entry.name || entry.model || "").trim();
    if (!rawTag) continue;
    const canon = canonicalModelTag(rawTag);
    installedCanonical.add(canon);
    const match = supportedByCanonical.get(canon);
    installedModels.push({
      id: match?.id ?? rawTag,
      tag: rawTag,
      name: match?.name ?? rawTag,
      sizeBytes: typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : null,
    });
  }

  const installedIds = installedModels.map((m) => m.id);
  const supported: ModelAvailability[] = models.map((model) => {
    const tag = ollamaModelTags[model.id]!;
    return {
      modelId: model.id,
      tag,
      installed: installedCanonical.has(canonicalModelTag(tag)),
      installedIds,
    };
  });

  return { installed: installedModels, supported };
}

function getConversations(): Conversation[] {
  return readStore<Conversation[]>("conversations", []);
}

function saveConversations(list: Conversation[]) {
  writeStore("conversations", list);
}

function isOpenAiEndpoint(base: string): boolean {
  return /:1234\b|\/v1\b/i.test(base);
}

async function handleHostedChat(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as {
    conversationId?: string;
    messageId?: string;
    modelId?: string;
    content?: string;
    webMode?: "off" | "auto" | "on";
    think?: boolean;
    systemPrompt?: string;
  };
  const content = (body.content ?? "").trim();
  const modelId = body.modelId ?? "";
  const conversationId = body.conversationId || crypto.randomUUID();
  const messageId = body.messageId || crypto.randomUUID();
  const assistantId = `${messageId}:assistant`;
  if (!content || !modelId) return jsonResponse({ error: "Missing message or model." }, 400);

  const modelTag = ollamaModelTags[modelId] ?? modelId;

  const now = new Date().toISOString();
  const conversations = getConversations();
  let conv = conversations.find((c) => c.id === conversationId);
  if (!conv) {
    conv = {
      id: conversationId,
      title: content.slice(0, 48),
      createdAt: now,
      updatedAt: now,
      modelTag,
      messages: [],
    };
    conversations.unshift(conv);
  }
  const priorMessages = conv.messages;
  const userMessage: StoredMessage = {
    id: messageId,
    conversationId,
    role: "user",
    content,
    createdAt: now,
    status: "complete",
  };
  const assistantMessage: StoredMessage = {
    id: assistantId,
    conversationId,
    role: "assistant",
    content: "",
    createdAt: now,
    status: "pending",
  };
  conv.messages = [...priorMessages, userMessage, assistantMessage];
  conv.updatedAt = now;
  conv.modelTag = modelTag;
  saveConversations(conversations);

  const memoryStore = readStore<{
    enabled: boolean;
    memories: Array<{
      id: string;
      content: string;
      category?: string;
      createdAt: string;
      updatedAt: string;
      sourceConversationId: string | null;
    }>;
  }>("memories", { enabled: true, memories: [] });
  const memoryEnabled = memoryStore.enabled !== false;
  const savedMemories = Array.isArray(memoryStore.memories) ? memoryStore.memories : [];

  const memoryMatch = content.match(
    /^(?:please\s+)?(?:remem?ber(?:\s+that)?|save\s+(?:this\s+)?to\s+memory(?:\s+that)?|keep\s+(?:this\s+)?in\s+memory(?:\s+that)?)\s*[:,]?\s*(.+)$/i,
  );
  const extractedMemory = memoryMatch?.[1]?.trim().slice(0, 400) || null;
  let updatedMemories = savedMemories;
  if (memoryEnabled && extractedMemory) {
    const normalized = extractedMemory.toLowerCase();
    const exists = savedMemories.some((m) => m.content.trim().toLowerCase() === normalized);
    if (!exists) {
      const memItem = {
        id: crypto.randomUUID(),
        content: extractedMemory,
        category: "fact",
        createdAt: now,
        updatedAt: now,
        sourceConversationId: conversationId,
      };
      updatedMemories = [memItem, ...savedMemories];
      writeStore("memories", { enabled: true, memories: updatedMemories });
    }
  }

  const internetEnabled = readStore<boolean>("internet", false);
  const webMode = body.webMode ?? (internetEnabled ? "auto" : "off");
  const isClockQuestion =
    /^(?:what(?:'s| is)?\s+(?:the\s+)?(?:current\s+|precise\s+|today'?s\s+)?(?:date|time|day|year|month|day of the week)|tell me (?:the )?(?:date|time))\b/i.test(
      content,
    );
  const isConversational =
    Boolean(extractedMemory) ||
    /^(?:hi|hello|hey|morning|good (?:morning|afternoon|evening)|thanks|thank you|ok|okay|what can you do|who are you|help)\b[?!.\s]*$/i.test(
      content,
    );
  const intent = searchIntent(content, priorMessages);
  const shouldSearch =
    (webMode === "on" && !extractedMemory) ||
    (webMode === "auto" &&
      internetEnabled &&
      intent.needed &&
      !isClockQuestion &&
      !isConversational);
  const searchQuery = intent.query || content.slice(0, 240);
  let webSearchEvent: WebSearch | undefined;

  const ollamaMessages: Array<{ role: string; content: string }> = [];

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const localClock = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date());

  const systemParts = [
    `Reference clock: ${localClock} (${timeZone}). ONLY mention the date or time if the user explicitly asks for it.`,
  ];
  if (memoryEnabled && updatedMemories.length > 0) {
    const memLines = updatedMemories
      .slice(0, 20)
      .map((m) => `- ${m.content}`)
      .join("\n");
    systemParts.push(
      `Saved user memories (use naturally when relevant; do not list them unless asked):\n${memLines}`,
    );
  }
  if (typeof body.systemPrompt === "string" && body.systemPrompt.trim()) {
    systemParts.push(body.systemPrompt.trim());
  }
  ollamaMessages.push({ role: "system", content: systemParts.join("\n\n") });

  if (shouldSearch && searchQuery) {
    try {
      const searchSignal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
      const searchRes = await nativeFetch!("/api/web-search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: searchQuery }),
        signal: searchSignal,
      });
      if (searchRes.ok) {
        const payload = (await searchRes.json()) as { sources?: WebSource[] };
        const sources = identifiedSources(payload.sources ?? []);
        webSearchEvent = {
          status: "complete",
          notice: sources.length
            ? `Searched the web (${sources.length} source${sources.length === 1 ? "" : "s"}).`
            : "Searched the web; no matching results found.",
          sources,
          searchedAt: new Date().toISOString(),
        };
        if (sources.length) {
          const contextLines = sources
            .map((s, i) => `[${i + 1}] ${s.title} (${s.url}): ${s.snippet}`)
            .join("\n");
          ollamaMessages.push({
            role: "system",
            content: `Optional web search results (only use results that directly answer the user's question; ignore unrelated snippets):\n${contextLines}`,
          });
        }
      } else {
        webSearchEvent = {
          status: "unavailable",
          notice: "Web search is temporarily unavailable.",
          sources: [],
        };
      }
    } catch {
      webSearchEvent = {
        status: "unavailable",
        notice: "Web search timed out — answered locally.",
        sources: [],
      };
    }
  }

  for (const m of conv.messages) {
    if (m.id === assistantId) continue;
    if (m.status === "complete") ollamaMessages.push({ role: m.role, content: m.content });
  }

  const savedPrefs = readStore(`model-settings:${modelTag}`, automaticPreferences);
  const options: Record<string, number> = {
    num_ctx: savedPrefs.mode === "custom" && savedPrefs.context ? savedPrefs.context : 4096,
    num_predict: savedPrefs.mode === "custom" && savedPrefs.maxOutput ? savedPrefs.maxOutput : 1024,
  };
  if (savedPrefs.mode === "custom" && typeof savedPrefs.temperature === "number") {
    options["temperature"] = savedPrefs.temperature;
  }
  if (savedPrefs.mode === "custom" && typeof savedPrefs.topP === "number") {
    options["top_p"] = savedPrefs.topP;
  }

  const base = getOllamaBase();
  const useOpenAi = isOpenAiEndpoint(base);

  let llmRes: Response;
  try {
    if (useOpenAi) {
      llmRes = await nativeFetch!(`${base.replace(/\/v1$/, "")}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: modelTag,
          messages: ollamaMessages,
          stream: true,
          max_tokens: options["num_predict"],
          ...(typeof options["temperature"] === "number"
            ? { temperature: options["temperature"] }
            : {}),
        }),
        signal: request.signal,
      });
    } else {
      llmRes = await nativeFetch!(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: modelTag,
          messages: ollamaMessages,
          stream: true,
          keep_alive: "30m",
          ...(typeof body.think === "boolean" ? { think: body.think } : {}),
          options,
        }),
        signal: request.signal,
      });
    }
  } catch {
    return ollamaCorsError();
  }

  if (!llmRes.ok || !llmRes.body) {
    return jsonResponse({ error: `Local model server returned HTTP ${llmRes.status}.` }, 502);
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = llmRes.body.getReader();
  let accumulated = "";
  const startedMs = performance.now();
  let firstTokenMs: number | null = null;
  let tokenCount = 0;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      if (webSearchEvent) {
        controller.enqueue(encoder.encode(`${JSON.stringify({ webSearch: webSearchEvent })}\n`));
      }
      let pending = "";
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (useOpenAi) {
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (payload === "[DONE]") {
                controller.enqueue(encoder.encode(`${JSON.stringify({ done: true })}\n`));
                continue;
              }
              try {
                const parsed = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
                };
                const delta = parsed.choices?.[0]?.delta;
                const chunk = delta?.content ?? "";
                const thinking = delta?.reasoning_content ?? "";
                if (chunk) {
                  if (firstTokenMs === null) firstTokenMs = performance.now();
                  accumulated += chunk;
                  tokenCount++;
                }
                if (chunk || thinking) {
                  controller.enqueue(
                    encoder.encode(
                      `${JSON.stringify({
                        message: { content: chunk, ...(thinking ? { thinking } : {}) },
                        done: false,
                      })}\n`,
                    ),
                  );
                }
              } catch {
                /* ignore keepalive */
              }
              continue;
            }
            try {
              const parsed = JSON.parse(line) as {
                message?: { content?: string };
                done?: boolean;
                eval_count?: number;
              };
              if (typeof parsed.message?.content === "string" && parsed.message.content) {
                if (firstTokenMs === null) firstTokenMs = performance.now();
                accumulated += parsed.message.content;
                tokenCount++;
              }
              if (typeof parsed.eval_count === "number") tokenCount = parsed.eval_count;
            } catch {
              /* forward raw line */
            }
            controller.enqueue(encoder.encode(`${line}\n`));
          }
        }
        if (pending.trim() && !useOpenAi) controller.enqueue(encoder.encode(`${pending}\n`));
        if (useOpenAi) controller.enqueue(encoder.encode(`${JSON.stringify({ done: true })}\n`));
        const elapsedMs = Math.max(1, performance.now() - startedMs);
        const list = getConversations();
        const target = list.find((c) => c.id === conversationId);
        const msg = target?.messages.find((m) => m.id === assistantId);
        if (msg) {
          msg.content = accumulated;
          msg.status = accumulated ? "complete" : "error";
          if (webSearchEvent) msg.webSearch = webSearchEvent;
          if (memoryEnabled && updatedMemories.length > 0) msg.memoryUsed = true;
          if (accumulated) {
            msg.performance = {
              modelTag,
              elapsedMs: Math.round(elapsedMs),
              outputTokens: tokenCount,
              tokensPerSecond: Number(((tokenCount / elapsedMs) * 1000).toFixed(1)),
              ...(firstTokenMs !== null ? { runtimeMs: Math.round(firstTokenMs - startedMs) } : {}),
            };
          }
          saveConversations(list);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8" },
  });
}

async function handleHostedApi(url: URL, init?: RequestInit): Promise<Response | null> {
  const method = (init?.method ?? "GET").toUpperCase();
  const p = url.pathname;

  // Let the real Cloudflare Pages Function handle /api/web-search!
  if (p === "/api/web-search") return null;

  if (p === "/api/system") {
    return jsonResponse(detectBrowserSystemInfo());
  }

  if (p === "/api/models/warm" && method === "POST") {
    const base = getOllamaBase();
    if (isOpenAiEndpoint(base)) return jsonResponse({ ok: true });
    try {
      const body = init?.body ? (JSON.parse(String(init.body)) as { tag?: string }) : {};
      if (!body.tag) return jsonResponse({ ok: false }, 400);
      await nativeFetch!(`${base}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: body.tag, prompt: "", keep_alive: "30m" }),
        signal: init?.signal ?? null,
      });
      return jsonResponse({ ok: true });
    } catch {
      return jsonResponse({ ok: false }, 503);
    }
  }

  if (p === "/api/models") {
    try {
      if (method === "DELETE") {
        const body = init?.body ? (JSON.parse(String(init.body)) as { tag?: string }) : {};
        if (body.tag) {
          await nativeFetch!(`${getOllamaBase()}/api/delete`, {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: body.tag }),
            signal: init?.signal ?? null,
          });
        }
      }
      const inv = await fetchOllamaInventory(init?.signal);
      const modelId = url.searchParams.get("modelId");
      if (modelId) {
        const match = inv.supported.find((s) => s.modelId === modelId);
        if (!match) return jsonResponse({ error: "Unsupported model." }, 400);
        return jsonResponse(match);
      }
      return jsonResponse(inv);
    } catch {
      return ollamaCorsError();
    }
  }

  if (p === "/api/models/pull" && method === "POST") {
    try {
      const body = init?.body
        ? (JSON.parse(String(init.body)) as { modelId?: string; tag?: string })
        : {};
      const tag =
        (typeof body.tag === "string" && body.tag.trim()) ||
        (body.modelId ? ollamaModelTags[body.modelId] : undefined);
      if (!tag) return jsonResponse({ error: "Provide a valid Ollama model tag." }, 400);
      const res = await nativeFetch!(`${getOllamaBase()}/api/pull`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: tag, stream: true }),
        signal: init?.signal ?? null,
      });
      if (!res.ok) return jsonResponse({ error: `Ollama pull failed (HTTP ${res.status}).` }, 502);
      return res;
    } catch {
      return ollamaCorsError();
    }
  }

  if (p === "/api/chat" && method === "POST") {
    return handleHostedChat(new Request(url.href, init));
  }

  if (p === "/api/conversations") {
    const list = getConversations();
    if (method === "GET") {
      return jsonResponse(
        list.map(({ messages, ...summary }) => ({ ...summary, isEmpty: messages.length === 0 })),
      );
    }
    if (method === "POST") {
      const now = new Date().toISOString();
      const created: Conversation = {
        id: crypto.randomUUID(),
        title: "New chat",
        createdAt: now,
        updatedAt: now,
        modelTag: null,
        messages: [],
      };
      list.unshift(created);
      saveConversations(list);
      return jsonResponse(created, 201);
    }
  }

  const convMatch = p.match(/^\/api\/conversations\/([^/]+)$/);
  if (convMatch) {
    const id = decodeURIComponent(convMatch[1]!);
    const list = getConversations();
    const index = list.findIndex((c) => c.id === id);
    if (method === "GET") {
      if (index === -1) return jsonResponse({ error: "Conversation not found." }, 404);
      return jsonResponse(list[index]);
    }
    if (method === "PATCH") {
      if (index === -1) return jsonResponse({ error: "Conversation not found." }, 404);
      const patch = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const nextTitle = patch["title"];
      const nextModelTag = patch["modelTag"];
      if (typeof nextTitle === "string") list[index]!.title = nextTitle.trim().slice(0, 100);
      if (typeof nextModelTag === "string") list[index]!.modelTag = nextModelTag;
      list[index]!.updatedAt = new Date().toISOString();
      saveConversations(list);
      return jsonResponse(list[index]);
    }
    if (method === "DELETE") {
      if (index !== -1) {
        list.splice(index, 1);
        saveConversations(list);
      }
      return jsonResponse({ deleted: true });
    }
  }

  if (p.startsWith("/api/conversations/") && p.includes("/documents")) {
    return jsonResponse([]);
  }

  if (p === "/api/internet") {
    if (method === "PATCH" || method === "PUT" || method === "POST") {
      const body = init?.body ? (JSON.parse(String(init.body)) as { enabled?: boolean }) : {};
      const enabled = Boolean(body.enabled);
      writeStore("internet", enabled);
      return jsonResponse({ enabled });
    }
    return jsonResponse({ enabled: readStore<boolean>("internet", false) });
  }

  if (p === "/api/model-settings") {
    const tag = url.searchParams.get("tag") || "default";
    let preferences = readStore(`model-settings:${tag}`, automaticPreferences);
    if (method === "PATCH" || method === "PUT" || method === "POST") {
      preferences = init?.body ? JSON.parse(String(init.body)) : automaticPreferences;
      writeStore(`model-settings:${tag}`, preferences);
    }
    const sys = detectBrowserSystemInfo();
    return jsonResponse({
      tag,
      sizeBytes: null,
      preferences,
      limit: 8192,
      recommended: 4096,
      reason: "Browser estimate based on detected system memory.",
      modelContext: 8192,
      totalBytes: sys.memoryBytes,
      freeBytes: null,
      warning: null,
      options: { num_ctx: 4096, num_predict: 1024 },
      loaded: null,
    });
  }

  if (p === "/api/tasks") {
    const tasks = readStore<Array<Record<string, unknown>>>("tasks", []);
    if (method === "GET") return jsonResponse({ tasks, projects: [] });
    if (method === "POST") {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const bodyId = body["id"];
      if (body["kind"] === "delete" && typeof bodyId === "string") {
        const next = tasks.filter((t) => t["id"] !== bodyId);
        writeStore("tasks", next);
        return jsonResponse({ tasks: next, projects: [] });
      }
      const id = typeof bodyId === "string" && bodyId ? bodyId : crypto.randomUUID();
      const draft = (body["draft"] as Record<string, unknown> | undefined) ?? body;
      const item = {
        id,
        title: String(draft["title"] ?? "Untitled task"),
        notes: String(draft["notes"] ?? ""),
        status: String(draft["status"] ?? "open"),
        priority: String(draft["priority"] ?? "medium"),
        dueDate: draft["dueDate"] ?? null,
        dueTime: draft["dueTime"] ?? null,
        project: draft["project"] ?? null,
        recurrence: draft["recurrence"] ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const next = [item, ...tasks.filter((t) => t["id"] !== id)];
      writeStore("tasks", next);
      return jsonResponse({ tasks: next, projects: [] });
    }
  }

  if (p === "/api/calendar") {
    const events = readStore<Array<Record<string, unknown>>>("calendar", []);
    if (method === "GET") {
      if (url.searchParams.has("from")) return jsonResponse({ items: [], notices: [] });
      return jsonResponse(events);
    }
    if (method === "POST" || method === "PUT") {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const id = url.searchParams.get("id") || crypto.randomUUID();
      const item = { ...body, id, createdAt: new Date().toISOString() };
      writeStore("calendar", [item, ...events.filter((e) => e["id"] !== id)]);
      return jsonResponse(item);
    }
    if (method === "DELETE") {
      const id = url.searchParams.get("id");
      writeStore(
        "calendar",
        events.filter((e) => e["id"] !== id),
      );
      return jsonResponse({ deleted: true });
    }
  }

  if (p === "/api/reminders") {
    const data = readStore<{
      reminders: Array<Record<string, unknown>>;
      history: Array<Record<string, unknown>>;
      settings: { enabled: boolean; lead: number };
    }>("reminders", { reminders: [], history: [], settings: { enabled: true, lead: 15 } });
    if (method === "GET") {
      return jsonResponse({
        reminders: Array.isArray(data.reminders) ? data.reminders : [],
        history: Array.isArray(data.history) ? data.history : [],
        pending: [],
        settings: data.settings ?? { enabled: true, lead: 15 },
      });
    }
    if (method === "POST") {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (body["kind"] === "claim") return jsonResponse({ claimed: 0 });
      if (body["kind"] === "desktop") return jsonResponse({ reserved: false });
      if (body["kind"] === "settings") {
        data.settings = {
          enabled: Boolean(body["enabled"]),
          lead: Number(body["lead"] ?? 15),
        };
      } else if (body["kind"] === "save" && body["draft"]) {
        const bodyId = body["id"];
        const id = typeof bodyId === "string" && bodyId ? bodyId : crypto.randomUUID();
        const item = {
          ...(body["draft"] as Record<string, unknown>),
          id,
          createdAt: new Date().toISOString(),
        };
        data.reminders = [item, ...data.reminders.filter((r) => r["id"] !== id)];
      }
      writeStore("reminders", data);
      return jsonResponse({
        reminders: data.reminders,
        history: data.history,
        pending: [],
        settings: data.settings,
      });
    }
  }

  if (p === "/api/memories" || p.startsWith("/api/memories/")) {
    const data = readStore<{ enabled: boolean; memories: Array<Record<string, unknown>> }>(
      "memories",
      { enabled: true, memories: [] },
    );
    const list = Array.isArray(data.memories) ? data.memories : [];
    if (method === "GET") return jsonResponse({ enabled: Boolean(data.enabled), memories: list });
    if (method === "DELETE") {
      const id = p.replace("/api/memories/", "");
      const next = id && id !== "/api/memories" ? list.filter((m) => m["id"] !== id) : [];
      writeStore("memories", { enabled: Boolean(data.enabled), memories: next });
      return jsonResponse({ enabled: Boolean(data.enabled), memories: next });
    }
    if (method === "PATCH" || method === "POST" || method === "PUT") {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const id = p.startsWith("/api/memories/")
        ? decodeURIComponent(p.replace("/api/memories/", ""))
        : "";
      if (id && typeof body["content"] === "string") {
        const nextContent = body["content"].trim().slice(0, 400);
        const nextCategory =
          typeof body["category"] === "string" ? body["category"].trim().slice(0, 80) : undefined;
        const nextList = list.map((m) =>
          m["id"] === id
            ? {
                ...m,
                content: nextContent || m["content"],
                ...(nextCategory !== undefined ? { category: nextCategory } : {}),
                updatedAt: new Date().toISOString(),
              }
            : m,
        );
        writeStore("memories", { enabled: Boolean(data.enabled), memories: nextList });
        return jsonResponse({ enabled: Boolean(data.enabled), memories: nextList });
      }
      const enabled =
        typeof body["enabled"] === "boolean" ? body["enabled"] : Boolean(data.enabled);
      writeStore("memories", { enabled, memories: list });
      return jsonResponse({ enabled, memories: list });
    }
  }

  if (p === "/api/documents") {
    return jsonResponse([]);
  }

  if (p === "/api/document-search") {
    return jsonResponse({ status: "idle", progress: null, error: null });
  }

  return jsonResponse({ error: "Not available in hosted mode." }, 404);
}

export function installHostedBackend() {
  if (installed || !isHostedStaticOrigin()) return;
  installed = true;
  nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, window.location.origin);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
      const handled = await handleHostedApi(url, init);
      if (handled) return handled;
    }
    return nativeFetch!(input, init);
  };
}
