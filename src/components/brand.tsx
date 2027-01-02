export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <img
        src="/icons/icon-192.png"
        alt=""
        aria-hidden
        className="h-6 w-6 rounded-md object-cover shadow-sm"
      />
      <span className="font-mono text-xs font-medium tracking-[0.22em]">REBEL AI</span>
    </div>
  );
}

export function StatusDot({ tone = "success" }: { tone?: "success" | "primary" | "muted" }) {
  const cls = tone === "success" ? "bg-success" : tone === "primary" ? "bg-primary" : "bg-subtle";
  return (
    <span className="relative inline-flex h-2 w-2">
      {tone !== "muted" && (
        <span className={`absolute inset-0 animate-ping rounded-full opacity-40 ${cls}`} />
      )}
      <span className={`relative h-2 w-2 rounded-full ${cls}`} />
    </span>
  );
}
