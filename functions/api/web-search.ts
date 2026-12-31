// Cloudflare Pages Function: keyless DuckDuckGo web search for the hosted Rebel AI PWA.

const decodeEntities = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");

const plain = (value: string, limit: number) =>
  decodeEntities(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);

function unwrapDuckDuckGoUrl(rawHref: string): string {
  const cleaned = decodeEntities(rawHref).trim();
  if (!cleaned) return "";
  try {
    const parsed = new URL(cleaned, "https://duckduckgo.com");
    const uddg = parsed.searchParams.get("uddg");
    const target = uddg || parsed.href;
    const finalUrl = new URL(target);
    return finalUrl.protocol === "http:" || finalUrl.protocol === "https:" ? finalUrl.href : "";
  } catch {
    return "";
  }
}

function parseDuckDuckGoHtml(html: string) {
  const seen = new Set<string>();
  const sources: Array<{ title: string; url: string; snippet: string }> = [];
  const blockRegex = /<div[^>]*class="[^"]*\bresult\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  const linkRegex =
    /<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i;
  const snippetRegex =
    /<(?:a|div|span)[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i;

  const blocks = Array.from(html.matchAll(blockRegex), (m) => m[1] ?? "");
  const candidates = blocks.length ? blocks : [html];

  for (const block of candidates) {
    const linkMatch = block.match(linkRegex);
    if (!linkMatch) continue;
    const url = unwrapDuckDuckGoUrl(linkMatch[1] ?? "");
    if (!url || seen.has(url)) continue;
    const title = plain(linkMatch[2] ?? "", 200) || new URL(url).hostname;
    const snippetMatch = block.match(snippetRegex);
    const snippet = plain(snippetMatch?.[1] ?? "", 1200) || title;
    seen.add(url);
    sources.push({ title, url, snippet });
    if (sources.length === 5) break;
  }
  return sources;
}

export async function onRequestPost(context: { request: Request }) {
  try {
    const body = (await context.request.json().catch(() => ({}))) as { query?: unknown };
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 360) : "";
    if (!query) {
      return Response.json({ error: "Missing search query." }, { status: 400 });
    }
    const url = new URL("https://html.duckduckgo.com/html/");
    url.searchParams.set("q", query);
    const res = await fetch(url.href, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      },
      redirect: "follow",
    });
    if (!res.ok) {
      return Response.json(
        { error: "The search provider is unavailable. Try again later." },
        { status: 502 },
      );
    }
    const html = (await res.text()).slice(0, 512_000);
    const sources = parseDuckDuckGoHtml(html);
    return Response.json({ sources });
  } catch {
    return Response.json(
      { error: "Could not reach the search provider. Check your internet connection." },
      { status: 502 },
    );
  }
}
