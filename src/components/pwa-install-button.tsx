import { useState } from "react";
import { Download } from "lucide-react";
import { usePwaInstall } from "@/lib/pwa";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export function PwaInstallButton({ compact = false }: { compact?: boolean }) {
  const pwa = usePwaInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (pwa.installed) return null;

  async function handleClick() {
    if (pwa.canPrompt) {
      const result = await pwa.install();
      if (result === "unavailable") setGuideOpen(true);
    } else {
      setGuideOpen(true);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        className={
          compact
            ? "btn-secondary mb-2 w-full justify-start gap-2 text-xs"
            : "btn-secondary shrink-0 whitespace-nowrap gap-2"
        }
      >
        <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        Install desktop app
      </button>
      <AlertDialog open={guideOpen} onOpenChange={setGuideOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add Rebel AI to your Mac</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <p>
                  Rebel AI is ready to install as a standalone app on your MacBook Dock, Launchpad,
                  or Desktop.
                </p>
                {pwa.isSafari ? (
                  <ol className="list-decimal space-y-1.5 pl-5 text-foreground">
                    <li>
                      In Safari’s menu bar, click <strong>File → Add to Dock…</strong> (or click the
                      Share button and choose <strong>Add to Dock</strong>).
                    </li>
                    <li>
                      Confirm the name <strong>Rebel AI</strong> and click <strong>Add</strong>.
                    </li>
                  </ol>
                ) : (
                  <ol className="list-decimal space-y-1.5 pl-5 text-foreground">
                    <li>
                      In <strong>Chrome / Edge / Brave</strong>: click the{" "}
                      <strong>Install Rebel AI</strong> icon on the right side of the address bar,
                      or open the browser menu and select{" "}
                      <strong>Cast, save, and share → Install page as app</strong>.
                    </li>
                    <li>
                      In <strong>Safari on macOS</strong>: open <strong>File → Add to Dock…</strong>
                    </li>
                  </ol>
                )}
                <p className="text-xs text-subtle">
                  Keep your local Rebel AI server running (for example <code>npm run start</code>)
                  when launching the installed app.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Done</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
