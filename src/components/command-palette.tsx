import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Brain, Cpu, Globe, MessageSquarePlus, Server, Sparkles, Zap } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { appStore, useAppState } from "@/lib/store";
import {
  harnessStore,
  PERSONA_PRESETS,
  useHarnessState,
  warmModel,
  type WebMode,
} from "@/lib/harness";
import type { ConversationSummary } from "@/lib/types";

const nextWeb: Record<WebMode, WebMode> = { off: "auto", auto: "on", on: "off" };

export function CommandPalette({
  open,
  onOpenChange,
  conversations,
  onNewChat,
  onOpenEndpoint,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversations: ConversationSummary[];
  onNewChat: () => void;
  onOpenEndpoint: () => void;
}) {
  const navigate = useNavigate();
  const { installedModels, activeModelId } = useAppState();
  const harness = useHarnessState();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        onNewChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange, onNewChat]);

  function run(action: () => void) {
    onOpenChange(false);
    action();
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Search chats, switch models, toggle modes…" />
      <CommandList>
        <CommandEmpty>No matching commands.</CommandEmpty>
        <CommandGroup heading="Quick Actions">
          <CommandItem
            onSelect={() => {
              run(onNewChat);
            }}
          >
            <MessageSquarePlus className="mr-2 h-4 w-4 text-primary" />
            New Chat
          </CommandItem>
          <CommandItem
            onSelect={() => {
              run(() => harnessStore.set({ webMode: nextWeb[harness.webMode] }));
            }}
          >
            <Globe className="mr-2 h-4 w-4 text-primary" />
            Cycle Web Search (currently: {harness.webMode})
          </CommandItem>
          <CommandItem
            onSelect={() => {
              run(() =>
                harnessStore.set({
                  thinkMode: harness.thinkMode === "fast" ? "think" : "fast",
                }),
              );
            }}
          >
            {harness.thinkMode === "fast" ? (
              <Brain className="mr-2 h-4 w-4 text-primary" />
            ) : (
              <Zap className="mr-2 h-4 w-4 text-primary" />
            )}
            Switch to {harness.thinkMode === "fast" ? "Think" : "Fast"} mode
          </CommandItem>
          <CommandItem
            onSelect={() => {
              run(onOpenEndpoint);
            }}
          >
            <Server className="mr-2 h-4 w-4 text-primary" />
            Change Local AI Endpoint ({harness.endpointUrl})
          </CommandItem>
        </CommandGroup>

        {installedModels.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Switch Model">
              {installedModels.map((m) => (
                <CommandItem
                  key={m.id}
                  onSelect={() => {
                    run(() => {
                      appStore.set({ activeModelId: m.id, running: m.id });
                      void warmModel(m.tag);
                    });
                  }}
                >
                  <Cpu className="mr-2 h-4 w-4" />
                  <span>{m.name}</span>
                  <span className="ml-auto font-mono text-xs text-subtle">
                    {activeModelId === m.id ? "Active" : m.tag}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        <CommandSeparator />
        <CommandGroup heading="Personas">
          {PERSONA_PRESETS.map((p) => (
            <CommandItem
              key={p.id}
              onSelect={() => {
                run(() => harnessStore.set({ personaId: p.id }));
              }}
            >
              <Sparkles className="mr-2 h-4 w-4" />
              <span>{p.label}</span>
              <span className="ml-auto text-xs text-subtle">{p.description}</span>
            </CommandItem>
          ))}
        </CommandGroup>

        {conversations.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Recent Chats">
              {conversations.slice(0, 8).map((c) => (
                <CommandItem
                  key={c.id}
                  onSelect={() => {
                    run(() => {
                      void navigate({ to: "/chat", search: { conversation: c.id } });
                    });
                  }}
                >
                  {c.title}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        <CommandSeparator />
        <CommandGroup heading="Navigate">
          {(
            [
              ["/chat", "Chats"],
              ["/models", "Models"],
              ["/files", "Files"],
              ["/tasks", "Tasks"],
              ["/calendar", "Calendar"],
              ["/reminders", "Reminders"],
              ["/settings", "Settings"],
            ] as const
          ).map(([to, label]) => (
            <CommandItem
              key={to}
              onSelect={() => {
                run(() => {
                  void navigate({ to });
                });
              }}
            >
              Go to {label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
