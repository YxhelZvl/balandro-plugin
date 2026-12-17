// Balandro para Kino: habla con el FastAPI de balandro-cli y resuelve los
// enlaces con el plugin "Kino Resolver" (door "resolver").

// Servidor FastAPI de balandro-cli detrás del Cloudflare tunnel.
// (También se puede escribir otra URL en el ajuste "Servidor Balandro".)
const DEFAULT_SERVER = "https://alter-metro-postal-narrow.trycloudflare.com";

function baseUrl() {
  return String(kino.config.get("serverUrl") || DEFAULT_SERVER).replace(/\/+$/, "");
}

async function api(path, params) {
  const url = new URL(baseUrl() + path);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, value);
  }
  const res = await kino.fetch(url.toString(), { headers: { Accept: "application/json" } });
  if (!res.ok) throw kino.error("unavailable", "Servidor Balandro: " + res.status);
  const body = await res.json();
  if (!body || body.ok !== true) throw kino.error("unavailable", (body && body.error) || "Error del servidor Balandro");
  return body;
}

function toRef(ref) {
  try {
    return JSON.parse(ref);
  } catch (e) {
    return { url: String(ref) };
  }
}

function toItem(entry, index, source) {
  return {
    id: "it-" + index,
    ref: JSON.stringify({ url: entry.url, label: entry.label, source }),
    title: entry.label || "?",
    kind: "movie",
  };
}

export async function home() {
  const data = await api("/api/menu");
  const items = (data.items || []).filter((x) => x.folder).map((x, i) => toItem(x, i, "menu"));
  return [{ id: "balandro", title: "Balandro", items }];
}

export async function browse(ref) {
  const info = toRef(ref);
  const data = await api("/api/menu", { param: info.url });
  return { items: (data.items || []).map((x, i) => toItem(x, i, "menu")), hasMore: false };
}

export async function search(query) {
  const q = typeof query === "string" ? query : (query && query.q) || "";
  if (!q) return [];
  const data = await api("/api/search", { q });
  return (data.items || []).map((x, i) => toItem(x, i, "search"));
}

export async function resolve(ref) {
  const info = toRef(ref);
  const data = await api("/api/resolve", { url: info.url });
  const play = data.play;
  if (!play) throw kino.error("not_found", "Ese item no tiene un enlace reproducible");
  let result;
  try {
    result = await kino.plugins.call("resolver", "resolve", { url: play.url, referer: baseUrl() + "/" });
  } catch (e) {
    throw kino.error("provider_missing", "Instala el plugin Kino Resolver para reproducir este enlace");
  }
  const streams = (result && result.streams) || [];
  if (!streams.length) throw kino.error("not_found", (result && result.error) || "El resolver no encontró un stream");
  const best = streams[0];
  const headers = {};
  for (const h of best.headers || []) headers[h.name] = h.value;
  if (best.referer) headers.Referer = best.referer;
  const stream = { url: best.url, headers };
  if (best.kind === "hls" || /\.m3u8(\?|$)/.test(best.url)) stream.mime = "application/vnd.apple.mpegurl";
  return stream;
}
