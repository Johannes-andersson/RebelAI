import { useSyncExternalStore } from "react";
import { installHostedBackend } from "./hosted-backend";

installHostedBackend();

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PwaState {
  installed: boolean;
  canPrompt: boolean;
  isSafari: boolean;
  isMac: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
let state: PwaState = {
  installed: false,
  canPrompt: false,
  isSafari: false,
  isMac: false,
};

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function detectPlatform(): Pick<PwaState, "installed" | "isSafari" | "isMac"> {
  if (typeof window === "undefined") {
    return { installed: false, isSafari: false, isMac: false };
  }
  const ua = navigator.userAgent;
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua);
  const standaloneMedia =
    typeof window.matchMedia === "function" &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches);
  const iosStandalone =
    "standalone" in navigator && (navigator as { standalone?: boolean }).standalone === true;
  return { installed: standaloneMedia || iosStandalone, isSafari, isMac };
}

function updateState(patch: Partial<PwaState>) {
  const next = { ...state, ...patch };
  if (
    next.installed === state.installed &&
    next.canPrompt === state.canPrompt &&
    next.isSafari === state.isSafari &&
    next.isMac === state.isMac
  ) {
    return;
  }
  state = next;
  emit();
}

export function initPwa() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  updateState(detectPlatform());

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    updateState({ canPrompt: true });
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    updateState({ installed: true, canPrompt: false });
  });

  if (typeof window.matchMedia === "function") {
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", () => {
      updateState(detectPlatform());
    });
  }

  if ("serviceWorker" in navigator) {
    const isSecure =
      window.isSecureContext ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (isSecure) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        /* Service worker registration is best-effort. */
      });
    }
  }
}

export async function promptPwaInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  const prompt = deferredPrompt;
  deferredPrompt = null;
  updateState({ canPrompt: false });
  await prompt.prompt();
  const choice = await prompt.userChoice;
  if (choice.outcome === "accepted") {
    updateState({ installed: true });
  }
  return choice.outcome;
}

const serverSnapshot: PwaState = {
  installed: false,
  canPrompt: false,
  isSafari: false,
  isMac: false,
};

export function usePwaInstall() {
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => serverSnapshot,
  );
  return { ...snapshot, install: promptPwaInstall };
}
