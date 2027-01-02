import { useState } from "react";
import { Server } from "lucide-react";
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
  ENDPOINT_PRESETS,
  harnessStore,
  testEndpointConnection,
  useHarnessState,
} from "@/lib/harness";

export function EndpointSwitcherDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const harness = useHarnessState();
  const [draftUrl, setDraftUrl] = useState(harness.endpointUrl);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  async function runTest(target: string) {
    setTesting(true);
    setStatus(null);
    const result = await testEndpointConnection(target);
    setStatus({ ok: result.ok, message: result.message });
    setTesting(false);
  }

  function save() {
    const clean = draftUrl.trim().replace(/\/+$/, "");
    if (!clean) return;
    harnessStore.set({ endpointUrl: clean, warmModelTag: null, warmingModel: null });
    onOpenChange(false);
    onSaved?.();
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraftUrl(harness.endpointUrl);
          setStatus(null);
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" aria-hidden="true" />
            Local AI Endpoint
          </AlertDialogTitle>
          <AlertDialogDescription>
            Connect to Ollama, LM Studio, or another local AI server on your Mac or LAN.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {ENDPOINT_PRESETS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                onClick={() => {
                  setDraftUrl(preset.url);
                  void runTest(preset.url);
                }}
                className={`btn-secondary h-8 text-xs ${
                  draftUrl === preset.url ? "border-primary/60 text-foreground" : ""
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <label className="block text-sm">
            <span className="text-xs text-muted-foreground">Endpoint URL</span>
            <input
              type="url"
              value={draftUrl}
              onChange={(e) => setDraftUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434"
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testing || !draftUrl.trim()}
              onClick={() => {
                void runTest(draftUrl);
              }}
              className="btn-secondary h-8 text-xs"
            >
              {testing ? "Testing…" : "Test connection"}
            </button>
            {status && (
              <p
                role="status"
                className={`text-xs ${status.ok ? "text-success" : "text-destructive"}`}
              >
                {status.message}
              </p>
            )}
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <button type="button" disabled={!draftUrl.trim()} onClick={save} className="btn-primary">
            Save & reconnect
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
