import { ChatMemoryAction } from "@/components/chat-memory-action";
import { ChatReminderAction } from "@/components/reminders-page";
import { ChatTaskAction } from "@/components/chat-task-action";
import { documentAnswerText } from "@/lib/document-config";
import type { StoredMessage } from "@/lib/types";
import { AttachmentComposer } from "@/components/attachment-composer";
import { FileScope } from "@/components/file-scope";
import { encodeFile, fileUrl, isImage } from "@/lib/attachment-config";
import { ChatCalendarAction } from "@/components/chat-calendar-action";
import { GenerationPerformance } from "@/components/generation-performance";
import { AssistantMessage } from "@/components/assistant-message";
import { CopyButton } from "@/components/copy-button";
import { webAnswerText } from "@/lib/web-search";
import { WebSources } from "@/components/web-sources";
import { useDocuments } from "@/hooks/use-documents";
import { ConversationDocuments, MessageSources } from "@/components/conversation-documents";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Brain, Globe, Sparkles, Zap } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { StatusDot } from "@/components/brand";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  harnessStore,
  PERSONA_PRESETS,
  useHarnessState,
  type PersonaId,
  type WebMode,
} from "@/lib/harness";

import { useConversationChat } from "@/hooks/use-conversation-chat";
import { useAppState } from "@/lib/store";

export const Route = createFileRoute("/chat")({
  validateSearch: (search: Record<string, unknown>): { conversation?: string } =>
    typeof search["conversation"] === "string" ? { conversation: search["conversation"] } : {},
  head: () => ({
    meta: [
      { title: "Chat — Rebel AI" },
      { name: "description", content: "Chat privately with AI running on your own computer." },
      { property: "og:title", content: "Chat — Rebel AI" },
      {
        property: "og:description",
        content: "Chat privately with AI running on your own computer.",
      },
    ],
  }),
  component: ChatPage,
});

const suggestions = [
  "Help me code something",
  "Explain something",
  "Write something",
  "Brainstorm an idea",
];

function documentCount(message: StoredMessage) {
  return message.sources?.length || message.activity?.some((a) => a.tool === "documents")
    ? (message.sources?.length ?? 0)
    : undefined;
}

function ChatPage() {
  const { conversation } = Route.useSearch();
  const [draftVersion, setDraftVersion] = useState(0);
  return (
    <ChatSession
      key={conversation ?? `new-${draftVersion}`}
      conversationId={conversation}
      resetDraft={() => setDraftVersion((v) => v + 1)}
    />
  );
}

const nextWebMode: Record<WebMode, WebMode> = {
  off: "auto",
  auto: "on",
  on: "off",
};

function ChatSession({
  conversationId,
  resetDraft,
}: {
  conversationId: string | undefined;
  resetDraft: () => void;
}) {
  const { activeModelId, installedModels } = useAppState();
  const harness = useHarnessState();
  const model = installedModels.find((m) => m.id === activeModelId);
  const modelName = model?.name ?? "No model selected";
  const chat = useConversationChat(conversationId);
  const documents = useDocuments(conversationId);
  const fileInput = useRef<HTMLInputElement>(null);
  const { messages, streaming, error } = chat;
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [fileIds, setFileIds] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [attachmentError, setAttachmentError] = useState("");
  const [personaModalOpen, setPersonaModalOpen] = useState(false);
  const [customPromptDraft, setCustomPromptDraft] = useState(harness.customSystemPrompt);
  const preparingRef = useRef(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmEdit, setConfirmEdit] = useState(false);
  const following = useRef(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (following.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, chat.thinkingByMessage]);
  useEffect(() => {
    if (!streaming) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") chat.stop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [streaming, chat]);
  function resend() {
    if (!editing || !editing.text.trim() || chat.pending) return;
    const index = messages.findIndex((m) => m.id === editing.id);
    if (messages.slice(index + 1).some((m) => m.role === "user") && !confirmEdit) {
      setConfirmEdit(true);
      return;
    }
    following.current = true;
    void chat.revise(editing.id, "edit", editing.text, () => {
      setEditing(null);
      setConfirmEdit(false);
    });
  }
  async function send() {
    if (preparingRef.current) return;
    if (
      editing ||
      !input.trim() ||
      !model ||
      chat.loading ||
      chat.modelLoading ||
      chat.modelUnavailable ||
      chat.pending ||
      chat.saving
    )
      return;
    following.current = true;
    preparingRef.current = true;
    setPreparing(true);
    setAttachmentError("");
    try {
      const encoded = attachments.length ? await Promise.all(attachments.map(encodeFile)) : [];
      await chat.send(
        input,
        undefined,
        () => {
          setInput("");
          setAttachments([]);
        },
        encoded,
        fileIds,
      );
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : "Could not read attachments.");
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
  }

  return (
    <AppShell
      onNewChat={() => {
        chat.stop();
        if (!conversationId) resetDraft();
        setInput("");
        setEditing(null);
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-8 py-4">
        <div>
          <h1 className="font-medium">Rebel AI</h1>
          <p className="text-xs text-muted-foreground">
            {chat.loading || chat.modelLoading
              ? "Checking saved model…"
              : chat.modelUnavailable
                ? "Ollama unavailable"
                : `${modelName} • Local${model ? ` · ${model.tag}` : ""}${
                    model && harness.warmingModel === model.tag
                      ? " · Warming…"
                      : model && harness.warmModelTag === model.tag
                        ? " · Warm"
                        : ""
                  }`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border border-input bg-panel px-2.5 h-9">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <select
              aria-label="System persona"
              value={harness.personaId}
              onChange={(e) => {
                const next = e.target.value as PersonaId;
                harnessStore.set({ personaId: next });
                if (next === "custom") {
                  setCustomPromptDraft(harness.customSystemPrompt);
                  setPersonaModalOpen(true);
                }
              }}
              className="bg-transparent text-xs outline-none"
            >
              {PERSONA_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            {harness.personaId === "custom" && (
              <button
                type="button"
                onClick={() => {
                  setCustomPromptDraft(harness.customSystemPrompt);
                  setPersonaModalOpen(true);
                }}
                className="text-xs text-primary hover:underline"
              >
                Edit
              </button>
            )}
          </div>
          <select
            aria-label="Conversation model"
            value={activeModelId}
            disabled={
              chat.pending ||
              chat.loading ||
              chat.modelLoading ||
              chat.modelUnavailable ||
              chat.saving ||
              installedModels.length === 0
            }
            onChange={(e) => {
              void chat.selectModel(e.target.value);
            }}
            className="h-9 rounded-md border border-input bg-panel px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          >
            {!model && (
              <option value="">
                {installedModels.length ? "Select a model" : "No installed model"}
              </option>
            )}
            {installedModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto"
        onScroll={() => {
          const el = scrollRef.current;
          if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
        }}
      >
        {chat.loading ? (
          <p role="status" className="px-8 py-10 text-muted-foreground">
            Loading conversation…
          </p>
        ) : messages.length === 0 ? (
          <div className="screen-enter flex h-full flex-col items-center justify-center px-8">
            <h2 className="text-4xl font-semibold tracking-tight">What are we building today?</h2>
            <div className="mt-8 flex flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => setInput(s + " ")}
                  className="btn-secondary h-9 rounded-full px-4"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-8 px-8 py-10">
            {messages.map((m, index) =>
              m.role === "user" ? (
                <div key={m.id} className="group flex flex-col items-end gap-1 animate-in fade-in">
                  {editing?.id === m.id ? (
                    <div className="w-full rounded-lg border border-border bg-panel p-3">
                      <textarea
                        aria-label="Edit message"
                        autoFocus
                        className="min-h-28 w-full resize-y bg-transparent p-2 outline-none"
                        value={editing.text}
                        disabled={chat.pending}
                        onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setEditing(null);
                            setConfirmEdit(false);
                          }
                        }}
                      />
                      {confirmEdit && (
                        <p role="alert" className="mb-2 text-sm text-muted-foreground">
                          Resending this message will permanently remove all later messages and
                          replace its reply.
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          className="btn-primary"
                          disabled={!editing.text.trim() || chat.pending}
                          onClick={resend}
                        >
                          {confirmEdit ? "Replace later messages" : "Resend"}
                        </button>
                        <button
                          className="btn-secondary"
                          disabled={chat.pending}
                          onClick={() => {
                            setEditing(null);
                            setConfirmEdit(false);
                          }}
                        >
                          Cancel edit
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {m.attachments?.map((f) =>
                        isImage(f.type) ? (
                          <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer">
                            <img
                              src={fileUrl(f.id)}
                              alt={f.filename}
                              className="max-h-60 max-w-full rounded-lg"
                            />
                          </a>
                        ) : (
                          <a
                            key={f.id}
                            href={fileUrl(f.id)}
                            target="_blank"
                            rel="noreferrer"
                            className="link-quiet"
                          >
                            {f.filename}
                          </a>
                        ),
                      )}
                      <p className="max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-panel-raised px-4 py-2.5">
                        {m.content}
                      </p>
                      <button
                        className="link-quiet rounded px-2 py-1 text-xs opacity-70 hover:opacity-100 focus-visible:opacity-100"
                        disabled={
                          chat.pending ||
                          chat.modelLoading ||
                          chat.modelUnavailable ||
                          chat.saving ||
                          !model
                        }
                        onClick={() => {
                          setEditing({ id: m.id, text: m.content });
                          setConfirmEdit(false);
                        }}
                      >
                        Edit
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div key={m.id} className="flex gap-4 animate-in fade-in">
                  <span className="mt-1 h-6 w-6 shrink-0 rounded-md bg-primary-soft" />
                  <div className="min-w-0 flex-1">
                    {chat.thinkingByMessage[m.id] && (
                      <details
                        open={m.id === streaming && !m.content}
                        className="mb-3 rounded-lg border border-border bg-panel/70 px-3 py-2 text-xs text-muted-foreground"
                      >
                        <summary className="cursor-pointer select-none font-medium text-foreground/80">
                          {m.id === streaming && !m.content ? "Thinking…" : "Thought process"}
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-subtle">
                          {chat.thinkingByMessage[m.id]}
                        </p>
                      </details>
                    )}
                    {m.content ? (
                      <AssistantMessage
                        content={m.content}
                        search={m.webSearch}
                        documentCount={documentCount(m)}
                      />
                    ) : (
                      <p className="text-subtle">
                        {m.status === "pending" ? "Thinking…" : "No reply was completed."}
                      </p>
                    )}
                    {m.id === streaming && chat.liveStats?.tokensPerSecond != null && (
                      <p className="mt-2 font-mono text-[11px] text-subtle">
                        {chat.liveStats.tokensPerSecond} tok/s
                        {chat.liveStats.ttftMs != null
                          ? ` · ${(chat.liveStats.ttftMs / 1000).toFixed(2)}s TTFT`
                          : ""}
                        {" · Esc to stop"}
                      </p>
                    )}
                    {m.status !== "complete" && m.id !== streaming && (
                      <p className="mt-2 text-xs text-subtle">
                        {m.status === "pending"
                          ? "Generation in progress…"
                          : "Incomplete reply — excluded from future context."}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <CopyButton
                        label="Copy Response"
                        text={documentAnswerText(
                          webAnswerText(m.content, m.webSearch),
                          documentCount(m),
                        )}
                      />
                      {index === messages.length - 1 &&
                        messages[index - 1]?.role === "user" &&
                        m.status !== "pending" && (
                          <button
                            className="link-quiet rounded px-2 py-1 focus-visible:outline"
                            disabled={
                              chat.pending ||
                              chat.modelLoading ||
                              chat.modelUnavailable ||
                              chat.saving ||
                              !model ||
                              !!editing
                            }
                            onClick={() => {
                              const user = messages[index - 1]!;
                              following.current = true;
                              void chat.revise(user.id, "regenerate", user.content);
                            }}
                          >
                            {m.status === "complete" ? "Regenerate" : "Retry reply"}
                          </button>
                        )}
                    </div>
                    {m.memoryAction && (
                      <ChatMemoryAction key={`memory:${m.id}`} action={m.memoryAction} />
                    )}
                    {m.reminderAction && (
                      <ChatReminderAction key={`reminder:${m.id}`} action={m.reminderAction} />
                    )}
                    {m.taskAction && (
                      <ChatTaskAction
                        key={`task:${m.id}`}
                        action={m.taskAction}
                        disabled={chat.pending}
                      />
                    )}
                    {m.calendarAction && (
                      <ChatCalendarAction
                        key={m.calendarAction.id}
                        action={m.calendarAction}
                        disabled={chat.pending}
                        conversationId={m.conversationId}
                      />
                    )}
                    {m.activity?.length ? (
                      <ul aria-label="Tools used" className="mt-2 text-xs text-muted-foreground">
                        {m.activity.map((a) => (
                          <li key={a.tool}>{a.notice}</li>
                        ))}
                      </ul>
                    ) : null}
                    <GenerationPerformance message={m} />
                    <MessageSources sources={m.sources} />
                    <WebSources search={m.webSearch} />
                    {m.memoryUsed && m.content && (
                      <p className="mt-2 text-xs text-muted-foreground">Memory used</p>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </div>

      <div className="mx-auto w-full max-w-3xl px-8 pb-6">
        {!model && (
          <p className="mb-3 text-sm text-muted-foreground">
            Install or select a model on the{" "}
            <a href="/models" className="underline">
              Models page
            </a>{" "}
            to start chatting.
          </p>
        )}
        {error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {error}{" "}
            <button
              className="link-quiet"
              onClick={() => {
                void chat.reload();
              }}
            >
              Reload history
            </button>
          </p>
        )}
        <ConversationDocuments documents={documents} disabled={chat.pending} />
        <FileScope ids={fileIds} onChange={setFileIds} disabled={chat.pending || preparing} />
        <AttachmentComposer
          files={attachments}
          onChange={setAttachments}
          disabled={chat.pending || preparing}
        />
        {attachmentError && (
          <p role="alert" className="text-destructive">
            {attachmentError}
          </p>
        )}
        {preparing && (
          <p role="status" className="text-xs">
            Processing request locally…
          </p>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,.txt,.md,.markdown"
          aria-label="Choose local attachment"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) documents.upload(file);
            event.target.value = "";
          }}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="panel flex flex-col gap-2 p-3 focus-within:border-border-strong"
        >
          <textarea
            disabled={!!editing || preparing}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder="Message Rebel AI..."
            className="resize-none bg-transparent px-2 py-1 outline-none placeholder:text-subtle"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <StatusDot /> {modelName}
              </span>
              <button
                type="button"
                onClick={() => harnessStore.set({ webMode: nextWebMode[harness.webMode] })}
                title="Cycle web search: Off, Auto, or Always On"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors ${
                  harness.webMode === "on"
                    ? "border-primary/50 bg-primary-soft text-primary"
                    : harness.webMode === "auto"
                      ? "border-border bg-muted/60 text-foreground"
                      : "border-border text-subtle hover:text-foreground"
                }`}
              >
                <Globe className="h-3 w-3" aria-hidden="true" />
                Web: {harness.webMode === "on" ? "On" : harness.webMode === "auto" ? "Auto" : "Off"}
              </button>
              <button
                type="button"
                onClick={() =>
                  harnessStore.set({
                    thinkMode: harness.thinkMode === "fast" ? "think" : "fast",
                  })
                }
                title="Toggle Fast mode vs. Reasoning/Thinking stream"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors ${
                  harness.thinkMode === "think"
                    ? "border-primary/50 bg-primary-soft text-primary"
                    : "border-border text-subtle hover:text-foreground"
                }`}
              >
                {harness.thinkMode === "think" ? (
                  <>
                    <Brain className="h-3 w-3" aria-hidden="true" />
                    Think
                  </>
                ) : (
                  <>
                    <Zap className="h-3 w-3" aria-hidden="true" />
                    Fast
                  </>
                )}
              </button>
            </div>
            <div className="flex items-center gap-2">
              {streaming ? (
                <button
                  type="button"
                  onClick={chat.stop}
                  aria-label="Stop generating"
                  className="btn-primary h-8 w-8 p-0"
                >
                  ■
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    preparing ||
                    !!editing ||
                    !input.trim() ||
                    chat.pending ||
                    chat.loading ||
                    chat.modelLoading ||
                    chat.modelUnavailable ||
                    chat.saving ||
                    !model
                  }
                  aria-label="Send"
                  className="btn-primary h-8 w-8 p-0"
                >
                  ↑
                </button>
              )}
            </div>
          </div>
        </form>
        <p className="mt-3 text-center text-xs text-subtle">
          {modelName}
          {model ? " • Selected for local chat" : ""} · Press ⌘K for command palette
        </p>
      </div>
      <AlertDialog open={personaModalOpen} onOpenChange={setPersonaModalOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Custom system prompt</AlertDialogTitle>
            <AlertDialogDescription>
              Sent as the system instruction for your local model when the Custom persona is active.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <textarea
            rows={5}
            value={customPromptDraft}
            onChange={(e) => setCustomPromptDraft(e.target.value)}
            placeholder="e.g. You are a senior TypeScript engineer. Answer concisely with runnable code."
            className="w-full rounded-md border border-input bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                harnessStore.set({
                  personaId: "custom",
                  customSystemPrompt: customPromptDraft.trim(),
                });
                setPersonaModalOpen(false);
              }}
            >
              Save instructions
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
