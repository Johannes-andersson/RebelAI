import { useSyncExternalStore } from "react";
import { readInstallProgress } from "./model-pull-progress";
import type { InstallProgress } from "./model-manager";

export type WebMode = "off" | "auto" | "on";
export type ThinkMode = "fast" | "think";
export type PersonaId = "default" | "coder" | "concise" | "writer" | "custom";

export interface PersonaPreset {
  id: PersonaId;
  label: string;
  description: string;
  systemPrompt: string;
}

export const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: "default",
    label: "Default",
    description: "Balanced everyday assistant",
    systemPrompt: "",
  },
  {
    id: "coder",
    label: "Coder",
    description: "Direct, idiomatic code with minimal fluff",
    systemPrompt:
      "You are an expert software engineer. Give direct, accurate, idiomatic code and concise technical explanations. Avoid filler.",
  },
  {
    id: "concise",
    label: "Concise",
    description: "Short, punchy bullet answers",
    systemPrompt:
      "Be maximally concise and direct. Answer in short sentences or tight bullet points unless asked for detail.",
  },
  {
    id: "writer",
    label: "Writer",
    description: "Clear, polished prose and editing",
    systemPrompt:
      "You are a skilled editor and writer. Write with clarity, natural rhythm, and strong structure.",
  },
  {
    id: "custom",
    label: "Custom",
    description: "Your own system instructions",
    systemPrompt: "",
  },
];

export const ENDPOINT_PRESETS = [
  { label: "Local Ollama", url: "http://127.0.0.1:11434", kind: "ollama" as const },
  { label: "LM Studio (OpenAI API)", url: "http://127.0.0.1:1234", kind: "openai" as const },
];

export const POPULAR_OLLAMA_TAGS = [
  "qwen3:8b",
  "llama3.2:3b",
  "gemma3:4b",
  "deepseek-r1:8b",
  "qwen2.5-coder:7b",
];

const HARNESS_KEY = "rebel-ai:harness:v1";
const HOSTED_OLLAMA_KEY = "rebel-ai:hosted:ollama-url";

export interface HarnessState {
  personaId: PersonaId;
  customSystemPrompt: string;
  webMode: WebMode;
  thinkMode: ThinkMode;
  endpointUrl: string;
  workspaceExpanded: boolean;
  warmingModel: string | null;
  warmModelTag: string | null;
}

const DEFAULT_STATE: HarnessState = {
  personaId: "default",
  customSystemPrompt: "",
  webMode: "auto",
  thinkMode: "fast",
  endpointUrl: "http://127.0.0.1:11434",
  workspaceExpanded: true,
  warmingModel: null,
  warmModelTag: null,
};

function loadInitialState(): HarnessState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = localStorage.getItem(HARNESS_KEY);
    const savedEndpoint = localStorage.getItem(HOSTED_OLLAMA_KEY)?.trim();
    const parsed = raw ? (JSON.parse(raw) as Partial<HarnessState>) : {};
    return {
      ...DEFAULT_STATE,
      ...parsed,
      endpointUrl: savedEndpoint || parsed.endpointUrl || DEFAULT_STATE.endpointUrl,
      warmingModel: null,
      warmModelTag: null,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

let state: HarnessState = loadInitialState();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function persist(next: HarnessState) {
  if (typeof window === "undefined") return;
  try {
    const { warmingModel: _w, warmModelTag: _wt, ...serializable } = next;
    localStorage.setItem(HARNESS_KEY, JSON.stringify(serializable));
    localStorage.setItem(HOSTED_OLLAMA_KEY, next.endpointUrl.replace(/\/+$/, ""));
  } catch {
    /* ignore storage quota errors */
  }
}

export const harnessStore = {
  get: () => state,
  set(patch: Partial<HarnessState>) {
    state = { ...state, ...patch };
    persist(state);
    emit();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useHarnessState(): HarnessState {
  return useSyncExternalStore(harnessStore.subscribe, harnessStore.get, () => DEFAULT_STATE);
}

export function activeSystemPrompt(s: HarnessState = state): string | undefined {
  if (s.personaId === "custom") {
    const custom = s.customSystemPrompt.trim();
    return custom || undefined;
  }
  const preset = PERSONA_PRESETS.find((p) => p.id === s.personaId);
  return preset?.systemPrompt || undefined;
}

const thinkingListeners = new Set<(messageId: string, chunk: string) => void>();

export function subscribeThinking(listener: (messageId: string, chunk: string) => void) {
  thinkingListeners.add(listener);
  return () => {
    thinkingListeners.delete(listener);
  };
}

export function emitThinking(messageId: string, chunk: string) {
  for (const listener of thinkingListeners) listener(messageId, chunk);
}

export async function warmModel(tag: string) {
  if (typeof window === "undefined" || !tag || state.warmModelTag === tag) return;
  harnessStore.set({ warmingModel: tag });
  try {
    const res = await fetch("/api/models/warm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok && harnessStore.get().warmingModel === tag) {
      harnessStore.set({ warmingModel: null, warmModelTag: tag });
      return;
    }
  } catch {
    /* Best-effort background warm-up */
  }
  if (harnessStore.get().warmingModel === tag) {
    harnessStore.set({ warmingModel: null });
  }
}

export async function pullCustomModelTag(
  tag: string,
  onProgress: (progress: InstallProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  const clean = tag.trim();
  if (!clean) throw new Error("Enter an Ollama model tag, e.g. qwen3:8b.");
  const response = await fetch("/api/models/pull", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tag: clean }),
    signal,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Could not pull ${clean} (HTTP ${response.status}).`);
  }
  await readInstallProgress(response, onProgress, signal);
}

export async function testEndpointConnection(
  rawUrl: string,
): Promise<{ ok: boolean; kind: "ollama" | "openai" | "unknown"; count: number; message: string }> {
  const base = rawUrl.trim().replace(/\/+$/, "");
  if (!base) return { ok: false, kind: "unknown", count: 0, message: "Enter an endpoint URL." };
  try {
    const ollamaRes = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (ollamaRes.ok) {
      const data = (await ollamaRes.json()) as { models?: unknown[] };
      const count = Array.isArray(data.models) ? data.models.length : 0;
      return {
        ok: true,
        kind: "ollama",
        count,
        message: `Connected to Ollama (${count} model${count === 1 ? "" : "s"} installed).`,
      };
    }
  } catch {
    /* try OpenAI-compatible endpoint */
  }
  try {
    const oaiRes = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(4000) });
    if (oaiRes.ok) {
      const data = (await oaiRes.json()) as { data?: unknown[] };
      const count = Array.isArray(data.data) ? data.data.length : 0;
      return {
        ok: true,
        kind: "openai",
        count,
        message: `Connected to OpenAI-compatible server (${count} model${count === 1 ? "" : "s"}).`,
      };
    }
  } catch {
    /* failed both */
  }
  return {
    ok: false,
    kind: "unknown",
    count: 0,
    message: `Cannot reach ${base}. Ensure the server is running with CORS enabled (e.g. launchctl setenv OLLAMA_ORIGINS "*").`,
  };
}
