import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.replace('::ffff:', '');
    if (net.isIPv4(mapped)) return isPrivateIPv4(mapped);
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // link-local
  }
  if (lower.startsWith('ff')) return true; // multicast
  return false;
}

export async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address starting with https:// or http://.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only public http:// and https:// URLs are allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Blocked private or local network address.');
  }

  if (net.isIPv4(host) && isPrivateIPv4(host)) {
    throw new Error('Blocked private IPv4 network address.');
  }
  if (net.isIPv6(host) && isPrivateIPv6(host)) {
    throw new Error('Blocked private IPv6 network address.');
  }

  // Resolve DNS and verify every returned record is public
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error('Could not resolve hostname.');
    }
    for (const rec of records) {
      if (rec.family === 4 && isPrivateIPv4(rec.address)) {
        throw new Error('Blocked URL resolving to a private network address.');
      }
      if (rec.family === 6 && isPrivateIPv6(rec.address)) {
        throw new Error('Blocked URL resolving to a restricted IPv6 address.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Blocked')) throw err;
    throw new Error('Could not safely verify host address. Check the URL and network connection.');
  }

  return parsed;
}

export function stripHtmlToCleanText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || 'Web Snapshot').replace(/\s+/g, ' ').trim();

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n\n');

  return { title, text: cleaned.slice(0, 120000) };
}

export function extractSitemapUrls(xml: string, maxUrls = 15): string[] {
  const matches = xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi);
  const urls: string[] = [];
  for (const m of matches) {
    if (urls.length >= maxUrls) break;
    if (m[1] && (m[1].startsWith('https://') || m[1].startsWith('http://'))) {
      urls.push(m[1].trim());
    }
  }
  return urls;
}

export function computeTextDiffSummary(prevText: string, nextText: string): string {
  const prevLines = new Set(
    prevText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 10)
  );
  const nextLines = nextText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 10);
  const nextSet = new Set(nextLines);

  let added = 0;
  let removed = 0;
  for (const line of nextSet) {
    if (!prevLines.has(line)) added++;
  }
  for (const line of prevLines) {
    if (!nextSet.has(line)) removed++;
  }
  if (added === 0 && removed === 0) return 'No material text changes detected.';
  return `+${added} line(s) added, -${removed} line(s) removed compared to previous version.`;
}

export async function safeFetchPublicWebPage(
  rawUrl: string
): Promise<{ finalUrl: string; contentType: string; title: string; text: string; contentHash: string; sitemapUrls?: string[] }> {
  let currentUrl = await validatePublicUrl(rawUrl);
  let redirects = 0;
  let response: Response | null = null;

  while (redirects <= 3) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'LegalAssistAI-ResearchFetcher/1.0 (Authorized Public Source Snapshot)',
          Accept: 'text/html,application/xml,text/xml,text/plain;q=0.9',
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) throw new Error('Redirect response had no destination URL.');
      const next = new URL(loc, currentUrl);
      currentUrl = await validatePublicUrl(next.toString());
      redirects++;
      continue;
    }
    break;
  }

  if (!response) throw new Error('Failed to fetch remote URL.');
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Access restricted by remote website (HTTP ${response.status}).`);
    }
    throw new Error(`Remote website returned HTTP ${response.status}.`);
  }

  const contentType = (response.headers.get('content-type') || 'text/plain').toLowerCase();
  const body = (await response.text()).slice(0, 400000);

  if (contentType.includes('xml') || currentUrl.pathname.endsWith('.xml')) {
    const urls = extractSitemapUrls(body, 15);
    const summaryText = urls.length
      ? `Sitemap discovered ${urls.length} public URL(s):\n` + urls.map((u, i) => `${i + 1}. ${u}`).join('\n')
      : 'No valid <loc> entries found in sitemap XML.';
    return {
      finalUrl: currentUrl.toString(),
      contentType,
      title: `Sitemap: ${currentUrl.hostname}`,
      text: summaryText,
      contentHash: crypto.createHash('sha256').update(body).digest('hex'),
      sitemapUrls: urls,
    };
  }

  const extracted = contentType.includes('html')
    ? stripHtmlToCleanText(body)
    : { title: currentUrl.hostname + currentUrl.pathname, text: body.slice(0, 120000) };

  return {
    finalUrl: currentUrl.toString(),
    contentType,
    title: extracted.title,
    text: extracted.text,
    contentHash: crypto.createHash('sha256').update(extracted.text).digest('hex'),
  };
}
