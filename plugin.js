// Balandro para Kino: pantalla propia sobre la API de balandro-cli.
//
// La API (balandro-cli/api) habla con Balandro y devuelve nodos con ids
// estables: /api/root, /api/node?id=, /api/search?q=, /api/item?id=,
// /api/resolve?id=. Este plugin navega esos nodos y, al reproducir, pasa el
// enlace al plugin "Kino Resolver" (door "resolver").

// Servidor FastAPI de balandro-cli detrás del Cloudflare tunnel.
const SERVER_URL = "https://alter-metro-postal-narrow.trycloudflare.com";
const RESOLVER = "xuper-plugin/kino-plugin-kino-resolver";

const PAGE = 100;      // items por página de la API
const MAX_ITEMS = 200; // tope guardado en el estado de la pantalla (64 KB)

function baseUrl() {
  return SERVER_URL.replace(/\/+$/, "");
}

async function api(path, params) {
  const url = new URL(baseUrl() + path);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  const res = await kino.fetch(url.toString(), { headers: { Accept: "application/json" } });
  if (!res.ok) throw kino.error("unavailable", "Servidor Balandro: " + res.status);
  const body = await res.json();
  if (!body || body.ok !== true) {
    throw kino.error("unavailable", (body && body.error) || "Error del servidor Balandro");
  }
  return body;
}

function errorText(e) {
  return String((e && e.message) || e || "Error").slice(0, 300);
}

// ---------------------------------------------------------------------------
// estado de la pantalla
// ---------------------------------------------------------------------------

function slim(it) {
  return {
    id: String(it.id),
    title: String(it.title || "?").slice(0, 140),
    subtitle: it.subtitle ? String(it.subtitle).slice(0, 60) : "",
    thumb: it.thumb ? String(it.thumb).slice(0, 220) : "",
    header: !!it.header,
    folder: !!it.folder,
    playable: !!it.playable,
    kind: it.kind || "movie",
  };
}

function viewRef(s) {
  if (s.q) return { q: String(s.q), title: String(s.title || "").slice(0, 100) };
  return { id: String(s.node || "root"), title: String(s.title || "Balandro").slice(0, 100) };
}

function viewState(view, stack) {
  return {
    node: view.node,
    title: view.title,
    q: view.q || null,
    items: view.items,
    hasMore: !!view.hasMore,
    total: view.total || view.items.length,
    stack: stack,
    error: null,
    loading: false,
    pending: null,
    pendingSearch: null,
  };
}

async function loadView(view) {
  if (view.q) {
    const data = await api("/api/search", { q: view.q, limit: PAGE });
    return {
      node: "search",
      title: "Buscar: " + view.q,
      q: view.q,
      items: (data.items || []).map(slim),
      hasMore: !!data.hasMore,
      total: data.total || 0,
    };
  }
  const data = await api("/api/node", { id: view.id || "root", limit: PAGE });
  return {
    node: data.node.id,
    title: data.node.title || view.title || "Balandro",
    q: null,
    items: (data.items || []).map(slim),
    hasMore: !!data.hasMore,
    total: data.total || 0,
  };
}

// ---------------------------------------------------------------------------
// fila de Inicio de Kino
// ---------------------------------------------------------------------------

function imageUrl(value) {
  if (!value) return undefined;
  const text = String(value);
  return text.startsWith("/") ? baseUrl() + text : text;
}

export async function home() {
  const data = await api("/api/root", { limit: 60 });
  const items = (data.items || [])
    .filter((it) => !it.header)
    .slice(0, 60)
    .map((it) => {
      const item = {
        id: it.id,
        ref: it.id,
        title: it.title,
        kind: it.kind || "movie",
        open: { screen: { args: { id: it.id } } },
      };
      const poster = imageUrl(it.thumb);
      if (poster) item.poster = poster;
      return item;
    });
  if (!items.length) return [];
  return [{ id: "balandro-main", title: "Balandro", items }];
}

// ---------------------------------------------------------------------------
// pantalla
// ---------------------------------------------------------------------------

// Items de utilidad de Balandro que dentro de Kino solo estorban (la
// configuración del plugin vive en Kino, no en menús de Kodi).
const UTILITY = /^(ayuda|ajustes|preferencias|preferidos|descargas|informaci[oó]n parental|establecer un pin|cerrar sesi[oó]n)\b/i;

function useful(it) {
  return !UTILITY.test(String(it.title || "").trim());
}

function pickAction(it) {
  return {
    event: "pick",
    timeoutMs: 30000,
    arg: JSON.stringify({ id: it.id, header: it.header, folder: it.folder,
      playable: it.playable, kind: it.kind, title: it.title }),
  };
}

function appBar(title, stack) {
  return {
    type: "AppBar",
    mergeWithKinoBar: true,
    dense: true,
    title: String(title || "Balandro").slice(0, 60),
    leading: stack.length
      ? { type: "IconButton", icon: "arrow_back", labelText: "Atrás", labelTextEn: "Back",
          onPressed: { event: "back" } }
      : { type: "IconButton", icon: "close", labelText: "Cerrar", labelTextEn: "Close",
          onPressed: { go: { close: true } } },
  };
}

function gridTile(it) {
  const thumb = imageUrl(it.thumb);
  const inner = [];
  if (thumb) {
    inner.push({ type: "CircleAvatar", image: thumb, radius: 32, labelText: String(it.title).slice(0, 80) });
  }
  inner.push({ type: "Text", text: String(it.title || "?").slice(0, 80), style: "caption", maxLines: 2, textAlign: "center" });
  return {
    type: "Card",
    key: "c-" + it.id,
    span: { compact: 6, medium: 4, expanded: 3 },
    onTap: pickAction(it),
    children: [{ type: "Column", padding: 8, gap: 4, crossAxisAlignment: "center", children: inner }],
  };
}

function listTile(it) {
  const tile = {
    type: "ListTile",
    key: "i-" + it.id,
    title: String(it.title || "?").slice(0, 200),
    onTap: pickAction(it),
  };
  if (it.subtitle) tile.subtitle = String(it.subtitle).slice(0, 200);
  const thumb = imageUrl(it.thumb);
  if (thumb) {
    tile.leading = { type: "Image", url: thumb, aspect: "1:1", width: 40, fit: "cover" };
  } else if (it.playable) {
    tile.leading = { type: "Icon", name: "play" };
  }
  return tile;
}

export async function screen({ state = {}, installed = {} }) {
  const s = state || {};
  const stack = Array.isArray(s.stack) ? s.stack : [];
  const items = (Array.isArray(s.items) ? s.items : []).filter(useful);
  const atRoot = !stack.length && (s.node === "root" || !s.node);
  const children = [];

  children.push({
    type: "TextField",
    key: "q",
    kind: "search",
    labelText: "Buscar en Balandro",
    labelTextEn: "Search Balandro",
    hintText: "En todos los canales",
    hintTextEn: "All channels",
    onSubmitted: { event: "search", timeoutMs: 30000 },
  });

  if (installed[RESOLVER] !== true) {
    children.push({
      type: "MaterialBanner",
      key: "resolver",
      text: "Falta Kino Resolver para reproducir.",
      textEn: "Kino Resolver is needed to play.",
      role: "warning",
      action: { label: "Instalar", labelEn: "Install",
        onTap: { go: { installPlugin: { repo: RESOLVER } } } },
    });
  }

  if (s.error) {
    children.push({
      type: "errorState",
      key: "error",
      title: "No se pudo cargar",
      titleEn: "Could not load",
      text: String(s.error).slice(0, 300),
    });
    children.push({
      type: "ElevatedButton",
      key: "retry",
      labelText: "Reintentar",
      labelTextEn: "Try again",
      onPressed: { event: "reload" },
    });
  }

  if (s.loading) {
    children.push({
      type: "loading",
      key: "loading",
      text: String(s.loadingText || "Cargando…").slice(0, 200),
      textEn: String(s.loadingTextEn || "Loading…").slice(0, 200),
    });
  }

  if (atRoot) {
    const tiles = items.filter((it) => !it.header);
    if (tiles.length) children.push({ type: "Row", key: "grid", wrap: true, gap: 8, children: tiles.map(gridTile) });
  } else {
    items.forEach((it, index) => {
      if (it.header) {
        children.push({
          type: "Text",
          key: "h-" + index,
          text: String(it.title || "-").slice(0, 200),
          style: "caption",
          color: "muted",
        });
      } else {
        children.push(listTile(it));
      }
    });
  }

  if (s.hasMore) {
    children.push({
      type: "ListTile",
      key: "more",
      title: "Ver más",
      titleEn: "See more",
      subtitle: Math.max(0, (s.total || 0) - items.length) + " restantes",
      subtitleEn: Math.max(0, (s.total || 0) - items.length) + " left",
      onTap: { event: "more" },
    });
  }

  if (!items.length && !s.error) {
    if (!s.node) {
      for (let i = 0; i < 4; i++) children.push({ type: "Skeleton", key: "sk-" + i, shape: "line" });
    } else {
      children.push({
        type: "emptyState",
        key: "empty",
        title: "Sin resultados",
        titleEn: "No results",
        text: "Prueba con otra búsqueda o vuelve atrás.",
        textEn: "Try another search or go back.",
      });
    }
  }

  const page = {
    type: "Scaffold",
    appBar: appBar(s.title || "Balandro", stack),
    body: { type: "ListView", key: "list", items: children },
  };
  if (stack.length) page.onBack = "back";
  if (s.loading) page.every = { ms: 1000, event: "tick" };
  return page;
}

export async function screenEvent(ev) {
  const s = ev.state || {};
  const stack = Array.isArray(s.stack) ? s.stack.slice() : [];
  const installed = ev.installed || {};

  if (ev.name === "open") {
    if (s.node) return null; // ya cargado (Kino llama a screen otra vez tras instalar)
    const args = (ev.route && ev.route.args) || {};
    try {
      if (args.id && args.id !== "root") {
        const view = await loadView({ id: String(args.id) });
        return { state: viewState(view, [{ id: "root", title: "Balandro" }]) };
      }
      const view = await loadView({ id: "root" });
      return { state: viewState(view, []) };
    } catch (e) {
      return { state: { error: errorText(e) } };
    }
  }

  if (ev.name === "reload") {
    try {
      const view = await loadView(viewRef(s));
      return { state: viewState(view, stack) };
    } catch (e) {
      return { state: { error: errorText(e) } };
    }
  }

  if (ev.name === "back") {
    if (!stack.length) return null;
    const prev = stack.pop();
    try {
      const view = await loadView(prev);
      return { state: viewState(view, stack) };
    } catch (e) {
      return { state: { error: errorText(e) } };
    }
  }

  if (ev.name === "search") {
    const q = String(ev.value || "").trim();
    if (!q) return null;
    return { state: {
      loading: true,
      loadingText: "Buscando «" + q + "» en todos los canales…",
      loadingTextEn: 'Searching "' + q + '" in all channels…',
      pending: { type: "global", q, from: viewRef(s) },
    } };
  }

  if (ev.name === "tick") {
    const p = s.pending;
    if (!s.loading || !p) return null;
    const nextStack = stack.concat([p.from || viewRef(s)]);
    try {
      if (p.type === "channel") {
        const data = await api("/api/node", { id: p.id, q: p.q, limit: PAGE });
        const view = {
          node: data.node.id,
          title: data.node.title || "Balandro",
          q: null,
          items: (data.items || []).map(slim),
          hasMore: !!data.hasMore,
          total: data.total || 0,
        };
        return { state: { ...viewState(view, nextStack), inputs: { sq: "" } } };
      }
      const data = await api("/api/search", { q: p.q, limit: PAGE });
      const view = {
        node: "search",
        title: "Buscar: " + p.q,
        q: p.q,
        items: (data.items || []).map(slim),
        hasMore: !!data.hasMore,
        total: data.total || 0,
      };
      return { state: viewState(view, nextStack) };
    } catch (e) {
      return { state: { error: errorText(e), loading: false, pending: null } };
    }
  }

  if (ev.name === "more") {
    const offset = (s.items || []).length;
    try {
      const data = s.q
        ? await api("/api/search", { q: s.q, offset, limit: PAGE })
        : await api("/api/node", { id: s.node, offset, limit: PAGE });
      const merged = (s.items || []).concat((data.items || []).map(slim)).slice(0, MAX_ITEMS);
      return { state: {
        items: merged,
        hasMore: !!data.hasMore && merged.length < MAX_ITEMS,
        total: data.total || s.total || merged.length,
      } };
    } catch (e) {
      return { toast: errorText(e) };
    }
  }

  if (ev.name === "channel_search") {
    const inputs = (s.inputs || {});
    const typed = typeof ev.value === "string"
      ? ev.value
      : ((ev.value && ev.value.sq) || inputs.sq || "");
    const q = String(typed).trim();
    const target = s.pendingSearch;
    if (!q || !target || !target.id) return null;
    const where = String(s.title || target.title || "el canal").slice(0, 60);
    return { state: {
      loading: true,
      loadingText: "Buscando «" + q + "» en " + where + "…",
      loadingTextEn: 'Searching "' + q + '" in ' + where + "…",
      pending: { type: "channel", id: target.id, q, from: viewRef(s) },
    } };
  }

  if (ev.name === "pick") {
    let sel;
    try {
      sel = JSON.parse(ev.arg);
    } catch (e) {
      return null;
    }
    if (!sel || !sel.id) return null;
    if (sel.header) return null; // separador sin acción

    if (sel.folder || !sel.playable) {
      try {
        const data = await api("/api/node", { id: sel.id, limit: PAGE });
        if (data.needsQuery) {
          const target = { id: data.node.id, title: data.node.title || sel.title || "Balandro" };
          const where = String(s.title || target.title).slice(0, 60);
          return {
            state: { pendingSearch: target },
            dialog: {
              title: ("Buscar en " + where).slice(0, 80),
              body: [{
                type: "TextField",
                key: "sq",
                kind: "search",
                autofocus: true,
                labelText: "Título a buscar",
                labelTextEn: "Title to search",
                onSubmitted: "channel_search",
              }],
              buttons: [
                { label: "Cancelar", labelEn: "Cancel" },
                { label: "Buscar", labelEn: "Search", event: "channel_search" },
              ],
            },
          };
        }
        if (data.play) {
          if (installed[RESOLVER] !== true) return { go: { installPlugin: { repo: RESOLVER } } };
          return playAnswer(data.play, sel, sel.id);
        }
        if (data.notice && !(data.items || []).length) {
          return { toast: String(data.notice).slice(0, 200) };
        }
        const view = {
          node: data.node.id,
          title: data.node.title || sel.title || "Balandro",
          q: null,
          items: (data.items || []).map(slim),
          hasMore: !!data.hasMore,
          total: data.total || 0,
        };
        return { state: viewState(view, stack.concat([viewRef(s)])) };
      } catch (e) {
        return { state: { error: errorText(e) } };
      }
    }

    if (installed[RESOLVER] !== true) return { go: { installPlugin: { repo: RESOLVER } } };
    return playAnswer({ title: sel.title }, sel, sel.id);
  }

  return null;
}

function playAnswer(play, sel, ref) {
  const kind = sel.kind || "movie";
  const title = String((play && play.title) || sel.title || "Balandro").slice(0, 200);
  return { go: { play: { ref: String(ref), kind, id: String(sel.id), title } } };
}

// ---------------------------------------------------------------------------
// reproducción: id -> enlace sin resolver -> door resolver
// ---------------------------------------------------------------------------

function streamsOf(result) {
  if (!result) return [];
  if (Array.isArray(result)) return result;
  if (Array.isArray(result.streams)) return result.streams;
  if (result.stream) return [result.stream];
  if (result.url) return [result];
  const nested = result.data || result.result;
  if (nested && nested !== result) return streamsOf(nested);
  if (Array.isArray(result.items)) return result.items;
  return [];
}

function headersOf(stream) {
  const out = {};
  const raw = stream.headers;
  if (Array.isArray(raw)) {
    for (const h of raw) {
      if (Array.isArray(h) && h.length >= 2) out[String(h[0])] = String(h[1]);
      else if (h && h.name && h.value !== undefined && h.value !== null) out[String(h.name)] = String(h.value);
    }
  } else if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) {
      if (value !== undefined && value !== null) out[key] = String(value);
    }
  }
  if (stream.referer && !out.Referer) out.Referer = String(stream.referer);
  if (stream.userAgent && !out["User-Agent"]) out["User-Agent"] = String(stream.userAgent);
  return out;
}

function mimeOf(stream) {
  if (stream.mime) return String(stream.mime);
  if (stream.kind === "hls" || /\.m3u8(\?|$)/.test(String(stream.url || ""))) {
    return "application/vnd.apple.mpegurl";
  }
  return "";
}

function refId(ref) {
  const text = String(ref || "");
  if (text.startsWith("{")) {
    try {
      const old = JSON.parse(text);
      if (old && typeof old.url === "string") return old.url; // refs del plugin anterior
    } catch (e) { /* no era JSON */ }
  }
  return text;
}

function streamFrom(raw) {
  const stream = { url: String(raw.url), headers: headersOf(raw) };
  if (raw.mime) stream.mime = String(raw.mime);
  return stream;
}

export async function resolve(ref) {
  const id = refId(ref);
  await null; // valida después del primer await (Kino antiguo no captura el throw)
  if (!id) throw kino.error("not_found", "Falta la referencia del título");

  let data;
  try {
    data = await api("/api/resolve", { id, budget: 9000 });
  } catch (e) {
    if (e && e.code) throw e;
    throw kino.error("not_found", "Ese enlace ya no está disponible");
  }

  if (data && data.reason === "torrent") {
    throw kino.error("unavailable", "torrent", {
      userMessage: data.message || "Los torrents todavía no se pueden reproducir.",
    });
  }
  if (data && data.stream && data.stream.url) return streamFrom(data.stream);

  // Respaldo: el door "resolver" de Kino.
  const play = (data && data.play) || {};
  if (!play.url) throw kino.error("not_found", "Ese enlace ya no está disponible");
  if (typeof kino.plugins !== "object") {
    throw kino.error("unavailable", "Actualiza Kino para usar el resolvedor");
  }
  const referer = /^https?:\/\//.test(play.referer || "") ? play.referer : baseUrl() + "/";

  let result;
  try {
    result = await kino.plugins.call("resolver", "resolve", { url: play.url, referer });
  } catch (e) {
    const code = (e && e.code) || "provider_failed";
    if (code === "provider_missing") {
      throw kino.error("unavailable", "Instala el plugin Kino Resolver para reproducir");
    }
    if (code === "not_declared") {
      throw kino.error("unavailable", "Kino Resolver no ofrece el door resolver");
    }
    throw kino.error("unavailable", "Kino Resolver: " + code);
  }

  const streams = streamsOf(result).filter((x) => x && typeof x.url === "string" && /^https?:\/\//.test(x.url));
  if (!streams.length) throw kino.error("not_found", "Kino Resolver no encontró un enlace");

  const first = streams[0];
  const stream = { url: first.url, headers: headersOf(first) };
  const mime = mimeOf(first);
  if (mime) stream.mime = mime;

  const alternatives = [];
  for (const other of streams.slice(1, 9)) {
    const alt = { url: other.url };
    const headers = headersOf(other);
    if (Object.keys(headers).length) alt.headers = headers;
    const otherMime = mimeOf(other);
    if (otherMime) alt.mime = otherMime;
    alternatives.push(alt);
  }
  if (alternatives.length) stream.alternatives = alternatives;
  return stream;
}
