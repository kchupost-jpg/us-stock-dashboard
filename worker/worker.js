// US stock dashboard public API + frontend host (Cloudflare Worker).
// Read-only. Data: Yahoo Finance chart API. No credentials, no private data.

const SYMBOLS = [
  ["^GSPC", "標普500", "index"], ["^IXIC", "納斯達克綜合", "index"],
  ["^DJI", "道瓊斯工業", "index"], ["^RUT", "羅素2000", "index"],
  ["^VIX", "VIX恐慌指數", "index"],
  ["AAPL", "蘋果", "stock"], ["MSFT", "微軟", "stock"],
  ["NVDA", "英偉達", "stock"], ["AMZN", "亞馬遜", "stock"],
  ["GOOGL", "Alphabet", "stock"], ["META", "Meta", "stock"],
  ["TSLA", "Tesla", "stock"], ["AVGO", "博通", "stock"],
  ["JPM", "摩根大通", "stock"], ["COST", "Costco", "stock"],
  ["WMT", "沃爾瑪", "stock"], ["UUUU", "Energy Fuels", "stock"],
  ["SPY", "SPY", "etf"], ["QQQ", "QQQ", "etf"], ["DIA", "DIA", "etf"],
  ["IWM", "IWM", "etf"], ["VTI", "VTI", "etf"], ["XLK", "XLK", "etf"],
  ["SCHD", "SCHD", "etf"], ["GLD", "GLD", "etf"],
];
const ALLOWED = new Map(SYMBOLS.map(s => [s[0], s]));
const RAW = "https://raw.githubusercontent.com/kchupost-jpg/us-stock-dashboard/main";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function cors(resp) {
  const h = new Headers(resp.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  return new Response(resp.body, { status: resp.status, headers: h });
}
function json(obj, status = 200, cacheSeconds = 60) {
  return cors(new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${cacheSeconds}`,
    },
  }));
}

async function yahoo(symbol, range) {
  const enc = encodeURIComponent(symbol);
  let lastErr;
  for (const host of ["query1", "query2"]) {
    try {
      const r = await fetch(
        `https://${host}.finance.yahoo.com/v8/finance/chart/${enc}?range=${range}&interval=1d&includePrePost=false`,
        { headers: { "User-Agent": UA }, cf: { cacheTtl: 60, cacheEverything: true } });
      if (!r.ok) throw new Error("Yahoo HTTP " + r.status);
      const payload = await r.json();
      const result = payload.chart.result[0];
      const meta = result.meta;
      const stamps = result.timestamp || [];
      const closes = (result.indicators.quote[0] || {}).close || [];
      const adjList = result.indicators.adjclose || [];
      const adj = adjList.length ? adjList[0].adjclose : null;
      const series = [];
      for (let i = 0; i < stamps.length; i++) {
        let v = adj && adj[i] != null ? adj[i] : closes[i];
        if (v == null) continue;
        const day = new Date(stamps[i] * 1000).toISOString().slice(0, 10);
        series.push([day, Math.round(v * 10000) / 10000]);
      }
      if (!series.length) throw new Error("empty series");
      const mDay = meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10) : null;
      if (mDay && meta.regularMarketPrice != null && series[series.length-1][0] < mDay)
        series.push([mDay, Math.round(meta.regularMarketPrice * 10000) / 10000]);
      return { meta, series };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function dashboard() {
  const symbols = await Promise.all(SYMBOLS.map(async ([symbol, name, group]) => {
    try {
      const { meta, series } = await yahoo(symbol, "1y");
      const price = meta.regularMarketPrice ?? series[series.length - 1][1];
      const marketDay = meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10) : null;
      const prev = (marketDay === series[series.length - 1][0] && series.length > 1)
        ? series[series.length - 2][1] : series[series.length - 1][1];
      const change = price - prev;
      const keep = group === "index" ? 260 : 150;
      return {
        symbol, name, group,
        price: Math.round(price * 10000) / 10000,
        prev_close: prev,
        change: Math.round(change * 10000) / 10000,
        change_pct: prev ? Math.round(change / prev * 100 * 10000) / 10000 : 0,
        currency: meta.currency || "USD",
        market_time: meta.regularMarketTime || null,
        series: series.slice(-keep),
      };
    } catch (e) {
      return { symbol, name, group, error: String(e), series: [] };
    }
  }));
  return {
    generated_at: new Date().toISOString(),
    source: "Yahoo Finance",
    symbols,
  };
}

export default {
  async scheduled(event, env, ctx) {
    // Daily warm-up after US close; the API itself always fetches fresh data.
    ctx.waitUntil(dashboard().catch(() => null));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    if (request.method !== "GET") return json({ error: "method not allowed" }, 405, 0);

    if (url.pathname === "/api/dashboard") {
      const cache = caches.default;
      const hit = await cache.match(request);
      if (hit) return cors(hit);
      const resp = json(await dashboard(), 200, 60);
      ctx.waitUntil(cache.put(request, resp.clone()));
      return resp;
    }

    if (url.pathname === "/api/history") {
      const symbol = (url.searchParams.get("symbol") || "").toUpperCase();
      if (!ALLOWED.has(symbol)) return json({ error: "unknown symbol" }, 400, 0);
      const cache = caches.default;
      const hit = await cache.match(request);
      if (hit) return cors(hit);
      try {
        const { meta, series } = await yahoo(symbol, "5y");
        const resp = json({
          symbol, name: ALLOWED.get(symbol)[1],
          generated_at: new Date().toISOString(),
          source: "Yahoo Finance",
          price: meta.regularMarketPrice ?? null,
          series,
        }, 200, 300);
        ctx.waitUntil(cache.put(request, resp.clone()));
        return resp;
      } catch (e) {
        return json({ error: String(e) }, 502, 0);
      }
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      const r = await fetch(RAW + "/index.html", { cf: { cacheTtl: 300, cacheEverything: true } });
      if (!r.ok) return new Response("Dashboard page unavailable", { status: 502 });
      return new Response(await r.text(), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" },
      });
    }

    if (url.pathname === "/data.json") {
      const r = await fetch(RAW + "/data.json", { cf: { cacheTtl: 300, cacheEverything: true } });
      if (!r.ok) return json({ error: "snapshot unavailable" }, 502, 0);
      return cors(new Response(await r.text(), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" },
      }));
    }

    if (url.pathname === "/health") return json({ ok: true }, 200, 0);
    return json({ error: "not found" }, 404, 0);
  },
};
