/* =========================================================
   Shortly – CleanURI + localStorage (fix CORS + fallbacks)
   ========================================================= */

const CLEANURI_URL = "https://cleanuri.com/api/v1/shorten";         // POST
const SHRTCO_URL   = "https://api.shrtco.de/v2/shorten?url=";        // GET
const ISGD_URL     = "https://is.gd/create.php?format=simple&url=";  // GET  <-- FIX: agrega "="

/* Proxies (úsalos SOLO cuando sea necesario)
   - CORS_PROXY: proxy passthrough (suele fallar en POST)
   - ALLORIGINS: proxy GET con CORS habilitado que retorna el cuerpo "raw"
*/
const CORS_PROXY  = "https://cors.isomorphic-git.org/"; // dejar vacío "" si no quieres probarlo
const ALLORIGINS  = "https://api.allorigins.win/raw?url=";

// IMPORTANTE: no fuerces proxy a todo; úsalo solo si detectas CORS.
const FORCE_PROXY = false;

const STORAGE_KEY = "shortly.links.v1";

const $form = document.getElementById("formShorten");
const $input = document.getElementById("urlInput");
const $btn = document.getElementById("btnShorten");
const $err = document.getElementById("formError");
const $list = document.getElementById("listLinks");
const $tpl = document.getElementById("tplItem");
const $clearAll = document.getElementById("btnClearAll");

// -------------------- Utils --------------------
const uid = () => (crypto.randomUUID?.() ?? String(Date.now() + Math.random()));
const fmtDate = (iso) => new Date(iso).toLocaleString();

function isValidUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// fetch con timeout
async function fetchWithTimeout(resource, options = {}) {
  const { timeoutMs = 12000, ...rest } = options;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(resource, { ...rest, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(id);
  }
}

// Persistencia
function loadLinks() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? [];
  } catch {
    return [];
  }
}
function saveLinks(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

// Estado
let links = loadLinks();
renderList();

// -------------------- Eventos --------------------
$form.addEventListener("submit", async (e) => {
  e.preventDefault();
  $err.textContent = "";

  const url = $input.value.trim();
  if (!isValidUrl(url)) {
    $err.textContent = "Ingrese una URL válida que comience por http(s)://";
    return;
  }

  $btn.disabled = true;
  $btn.textContent = "Acortando…";

  try {
    // 1) Intenta por el backend local (si lo tienes corriendo)
    const item = await shortenViaLocalServer(url)
      // 2) Si no hay backend, intenta CleanURI directo (POST)
      .catch(() => shortenViaCleanURI(url))
      // 3) Si CleanURI falla por CORS/POST, usa proveedores GET (shrtco/is.gd)
      .catch(() => shortenViaGetProviders(url));

    links.unshift(item);
    saveLinks(links);
    renderList();
    $form.reset();
    $input.focus();
  } catch (err) {
    console.error(err);
    $err.textContent = normalizeError(err);
  } finally {
    $btn.disabled = false;
    $btn.textContent = "Acortar";
  }
});

$clearAll.addEventListener("click", () => {
  if (!links.length) return;
  if (confirm("¿Borrar todo el historial de enlaces acortados?")) {
    links = [];
    saveLinks(links);
    renderList();
  }
});

// Delegación de eventos para copiar/eliminar
$list.addEventListener("click", async (e) => {
  const $item = e.target.closest(".item");
  if (!$item) return;
  const id = $item.dataset.id;
  const entry = links.find((x) => x.id === id);
  if (!entry) return;

  // Copiar
  if (e.target.matches(".btn--copy")) {
    try {
      await navigator.clipboard.writeText(entry.short);
      e.target.textContent = "¡Copiado!";
      setTimeout(() => (e.target.textContent = "Copiar"), 1200);
    } catch {
      alert("No se pudo copiar. Copia manualmente: " + entry.short);
    }
  }

  // Eliminar
  if (e.target.matches(".btn--delete")) {
    links = links.filter((x) => x.id !== id);
    saveLinks(links);
    renderList();
  }
});

// -------------------- Render --------------------
function renderList() {
  $list.innerHTML = "";

  if (!links.length) {
    $list.innerHTML = `
      <li class="item" style="justify-content:center;gap:8px">
        <span>💡 No hay enlaces aún. Pega una URL arriba y presiona <strong>Acortar</strong>.</span>
      </li>`;
    return;
  }

  const frag = document.createDocumentFragment();

  links.forEach((link) => {
    const node = $tpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = link.id;

    const $orig = node.querySelector(".item__original");
    const $date = node.querySelector(".item__date");
    const $short = node.querySelector(".item__short");

    $orig.textContent = link.original;
    $orig.href = link.original;
    $date.textContent = `Creado: ${fmtDate(link.createdAt)}`;
    $short.textContent = link.short;
    $short.href = link.short;

    frag.appendChild(node);
  });

  $list.appendChild(frag);
}

// -------------------- Proveedores --------------------

// 1) Backend local / serverless (recomendado)
async function shortenViaLocalServer(url) {
  const r = await fetchWithTimeout("/api/shorten", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    timeoutMs: 15000,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d?.short) {
    throw new Error(d?.error || "Proxy local falló");
  }
  return {
    id: uid(),
    original: d.original || url,
    short: d.short,
    createdAt: new Date().toISOString(),
  };
}

// 2) CleanURI (POST). Evita proxy forzado; si hay CORS, lanzará error y pasamos a GET.
async function shortenViaCleanURI(url) {
  const payload = new URLSearchParams();
  payload.set("url", url);

  // NO uses CORS_PROXY aquí por defecto; muchos proxys bloquean POST
  const res = await fetchWithTimeout(CLEANURI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: payload.toString(),
    timeoutMs: 12000,
  });

  // Si el navegador bloquea por CORS, lo verás como TypeError/NetworkError (catcheado arriba)
  const data = await res.json().catch(() => ({}));
  if (res.ok && !data.error && data.result_url) {
    return {
      id: uid(),
      original: url,
      short: data.result_url,
      createdAt: new Date().toISOString(),
    };
  }
  throw new Error(data?.error || "CleanURI rechazó la URL");
}

// 3) Proveedores GET con y sin proxy
async function shortenViaGetProviders(url) {
  // A) shrtco.de (GET)
  try {
    const base = SHRTCO_URL + encodeURIComponent(url);
    const res = await fetchWithTimeout(FORCE_PROXY && CORS_PROXY ? CORS_PROXY + base : base, {
      timeoutMs: 12000,
    });
    const d = await res.json();
    if (res.ok && d?.ok) {
      return {
        id: uid(),
        original: d.result.original_link,
        short: d.result.full_short_link,
        createdAt: new Date().toISOString(),
      };
    }
  } catch (e) {
    // seguimos con is.gd
  }

  // B) is.gd (GET texto plano)
  try {
    const base = ISGD_URL + encodeURIComponent(url);
    const res = await fetchWithTimeout(FORCE_PROXY && CORS_PROXY ? CORS_PROXY + base : base, {
      timeoutMs: 12000,
    });
    const txt = await res.text();
    if (res.ok && /^https?:\/\//i.test(txt)) {
      return {
        id: uid(),
        original: url,
        short: txt.trim(),
        createdAt: new Date().toISOString(),
      };
    }
  } catch (e) {
    // seguimos con AllOrigins (GET)
  }

  // C) AllOrigins como último recurso (solo GET)
  // shrtco a través de AllOrigins
  try {
    const res = await fetchWithTimeout(
      ALLORIGINS + encodeURIComponent(SHRTCO_URL + encodeURIComponent(url)),
      { timeoutMs: 12000 }
    );
    const d = await res.json();
    if (d?.ok) {
      return {
        id: uid(),
        original: d.result.original_link,
        short: d.result.full_short_link,
        createdAt: new Date().toISOString(),
      };
    }
  } catch {}

  // is.gd a través de AllOrigins (texto plano)
  try {
    const res = await fetchWithTimeout(
      ALLORIGINS + encodeURIComponent(ISGD_URL + encodeURIComponent(url)),
      { timeoutMs: 12000 }
    );
    const txt = await res.text();
    if (/^https?:\/\//i.test(txt)) {
      return {
        id: uid(),
        original: url,
        short: txt.trim(),
        createdAt: new Date().toISOString(),
      };
    }
  } catch {}

  throw new Error("No fue posible acortar la URL con los proveedores GET");
}

// -------------------- Normalización de errores --------------------
function normalizeError(err) {
  const m = String(err?.message || "").toLowerCase();
  if (
    m.includes("failed to fetch") ||
    m.includes("network") ||
    m.includes("cors") ||
    m.includes("typeerror")
  ) {
    return "No se pudo contactar a los servicios por CORS o red. Probé rutas alternativas (fallbacks). Activa el backend /api/shorten o prueba otra red.";
  }
  if (m.includes("abort")) return "Tiempo de espera agotado. Intenta otra vez.";
  return err.message || "Error inesperado. Intenta nuevamente.";
}