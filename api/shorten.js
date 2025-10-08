// Serverless proxy: CleanURI -> shrtco.de -> is.gd with fallbacks
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const { url } = await readBody(req);
    if (!url || !/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: 'URL inválida. Debe comenzar con http(s)://' });
    }

    const result = await shortenWithFallback(url);
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Error del servidor' });
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

async function shortenWithFallback(url) {
  // 1) CleanURI
  try {
    const payload = new URLSearchParams({ url });
    const r = await fetch('https://cleanuri.com/api/v1/shorten', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: payload.toString(),
    });
    const d = await r.json();
    if (r.ok && !d.error && d.result_url) {
      return { original: url, short: d.result_url };
    }
    throw new Error(d.error || 'CleanURI rechazó la URL');
  } catch (_) {
    // 2) shrtco
    try {
      const r2 = await fetch('https://api.shrtco.de/v2/shorten?url=' + encodeURIComponent(url));
      const d2 = await r2.json();
      if (r2.ok && d2.ok) {
        return { original: d2.result.original_link, short: d2.result.full_short_link };
      }
      throw new Error(d2.error || 'shrtco rechazó la URL');
    } catch (_) {
      // 3) is.gd
      const r3 = await fetch('https://is.gd/create.php?format=simple&url=' + encodeURIComponent(url));
      const t3 = await r3.text();
      if (r3.ok && /^https?:\/\//i.test(t3)) {
        return { original: url, short: t3.trim() };
      }
      throw new Error(t3 || 'is.gd rechazó la URL');
    }
  }
}


