// Cloudflare Pages Function: fast keyless web search for the hosted Rebel AI PWA.
// Runs DuckDuckGo HTML + DuckDuckGo Instant Answer + Wikipedia search in parallel
// with strict 3-second timeouts so Cloudflare edge IPs never hang chat.

interface WebSource {
  title: string;
  url: string;
  snippet: string;
}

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

function parseDuckDuckGoHtml(html: string): WebSource[] {
  const seen = new Set<string>();
  const sources: WebSource[] = [];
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

async function searchDuckDuckGoHtml(query: string): Promise<WebSource[]> {
  const url = new URL("https://html.duckduckgo.com/html/");
  url.searchParams.set("q", query);
  const res = await fetch(url.href, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) return [];
  const html = (await res.text()).slice(0, 512_000);
  return parseDuckDuckGoHtml(html);
}

async function searchDuckDuckGoInstant(query: string): Promise<WebSource[]> {
  const url = new URL("https://api.duckduckgo.com/");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("no_html", "1");
  url.searchParams.set("skip_disambig", "1");
  const res = await fetch(url.href, {
    headers: { Accept: "application/json", "User-Agent": "RebelAI/1.0" },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
  };
  const sources: WebSource[] = [];
  if (data.AbstractText && data.AbstractURL) {
    sources.push({
      title: plain(data.Heading || "DuckDuckGo Summary", 200),
      url: data.AbstractURL,
      snippet: plain(data.AbstractText, 1200),
    });
  }
  for (const topic of data.RelatedTopics ?? []) {
    if (topic.Text && topic.FirstURL && sources.length < 5) {
      sources.push({
        title: plain(topic.Text.split(" - ")[0] ?? topic.Text, 200),
        url: topic.FirstURL,
        snippet: plain(topic.Text, 1200),
      });
    }
  }
  return sources;
}

async function searchWikipedia(query: string): Promise<WebSource[]> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("list", "search");
  url.searchParams.set("srsearch", query);
  url.searchParams.set("srlimit", "5");
  url.searchParams.set("format", "json");
  const res = await fetch(url.href, {
    headers: {
      Accept: "application/json",
      "User-Agent": "RebelAI/1.0 (https://rebel-ai.pages.dev)",
    },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> };
  };
  const rows = data.query?.search ?? [];
  return rows
    .filter((r) => r.title && r.snippet)
    .slice(0, 5)
    .map((r) => ({
      title: plain(r.title!, 200),
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title!.replace(/ /g, "_"))}`,
      snippet: plain(r.snippet!, 1200),
    }));
}

export async function onRequestPost(context: { request: Request }) {
  try {
    const body = (await context.request.json().catch(() => ({}))) as { query?: unknown };
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 360) : "";
    if (!query) {
      return Response.json({ error: "Missing search query." }, { status: 400 });
    }

    const [ddgHtml, ddgInstant, wiki] = await Promise.allSettled([
      searchDuckDuckGoHtml(query),
      searchDuckDuckGoInstant(query),
      searchWikipedia(query),
    ]);

    const seen = new Set<string>();
    const combined: WebSource[] = [];
    for (const result of [ddgHtml, ddgInstant, wiki]) {
      if (result.status !== "fulfilled") continue;
      for (const item of result.value) {
        if (!item.url || seen.has(item.url)) continue;
        seen.add(item.url);
        combined.push(item);
        if (combined.length === 5) break;
      }
      if (combined.length === 5) break;
    }

    return Response.json({ sources: combined });
  } catch {
    return Response.json({ sources: [] });
  }
}
