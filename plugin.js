// Balandro para Kino: habla con balandro-cli y resuelve los
// enlaces con el plugin "Kino Resolver" (door "resolver").

// Servidor FastAPI de balandro-cli detrás del Cloudflare tunnel.
const SERVER_URL = "https://alter-metro-postal-narrow.trycloudflare.com";

function baseUrl() {
  return SERVER_URL.replace(/\/+$/, "");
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

// ---------------------------------------------------------------------------
// Pantalla propia: navega los menus de Balandro
// ---------------------------------------------------------------------------

function bar(title, stack) {
  return {
    type: "AppBar",
    mergeWithKinoBar: true,
    dense: true,
    title: title,
    leading: stack.length
      ? { type: "IconButton", icon: "arrow_back", labelText: "Atrás", onPressed: { event: "back" } }
      : { type: "IconButton", icon: "close", labelText: "Cerrar", onPressed: { close: true } },
  };
}

function tile(entry, index) {
  return {
    type: "ListTile",
    key: "i" + index,
    title: entry.label || "?",
    onTap: { event: "pick", arg: JSON.stringify(entry) },
  };
}

export async function screen({ state }) {
  const s = state || {};
  const stack = Array.isArray(s.stack) ? s.stack : [];
  const items = Array.isArray(s.items) ? s.items : [];
  const children = [];
  if (!stack.length) {
    children.push({
      type: "TextField",
      key: "q",
      kind: "search",
      labelText: "Buscar en Balandro",
      onSubmitted: "search",
    });
  }
  if (s.error) {
    children.push({ type: "errorState", title: "No se pudo cargar", text: String(s.error), retry: { event: "reload" } });
  }
  items.forEach((entry, index) => children.push(tile(entry, index)));
  if (!items.length && !s.error) children.push({ type: "Skeleton", shape: "block", height: 120 });
  return {
    type: "Scaffold",
    appBar: bar(String(s.title || "Balandro"), stack),
    body: { type: "ListView", key: "list", items: children },
  };
}

export async function screenEvent(ev) {
  const s = ev.state || {};
  const stack = Array.isArray(s.stack) ? s.stack.slice() : [];

  if (ev.name === "open" || ev.name === "reload") {
    try {
      const d = await api("/api/menu");
      return { state: { items: d.items || [], title: d.category || "Balandro", stack: [], error: null } };
    } catch (e) {
      return { state: { error: String((e && e.message) || e) } };
    }
  }

  if (ev.name === "back") {
    if (!stack.length) return null;
    const prev = stack.pop();
    try {
      const d = await api("/api/menu", { param: prev.url });
      return { state: { items: d.items || [], title: prev.label, stack, error: null } };
    } catch (e) {
      return { state: { error: String((e && e.message) || e) } };
    }
  }

  if (ev.name === "search") {
    const q = String(ev.value || "").trim();
    if (!q) return null;
    try {
      const d = await api("/api/search", { q });
      return { state: { items: d.items || [], title: "Buscar: " + q, stack: [], error: null } };
    } catch (e) {
      return { state: { error: String((e && e.message) || e) } };
    }
  }

  if (ev.name === "pick") {
    let entry;
    try {
      entry = JSON.parse(ev.arg);
    } catch (e) {
      return null;
    }
    try {
      if (entry.folder) {
        const d = await api("/api/menu", { param: entry.url });
        stack.push({ url: entry.url, label: String(s.title || "Balandro") });
        return { state: { items: d.items || [], title: entry.label, stack, error: null } };
      }
      const r = await api("/api/resolve", { url: entry.url });
      if (!r.play) return { toast: "Ese item no tiene un enlace reproducible" };
      return {
        go: {
          play: {
            ref: entry.url,
            kind: "movie",
            id: String(r.play.url || entry.url),
            title: String(r.play.title || entry.label || "").slice(0, 200),
          },
        },
      };
    } catch (e) {
      return { state: { error: String((e && e.message) || e) } };
    }
  }

  return null;
}
