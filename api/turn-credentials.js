// Server-side proxy for short-lived Metered Open Relay TURN credentials.
// Set METERED_APP_NAME (the subdomain only) and METERED_TURN_API_KEY in Vercel.
// Never expose the Metered API key to the browser.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ configured: false, error: 'Method not allowed' });
  }

  const rawName = String(process.env.METERED_APP_NAME || '').trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\.metered\.live\/?$/i, '');
  const apiKey = String(process.env.METERED_TURN_API_KEY || '').trim();
  const validName = /^[a-z0-9][a-z0-9-]{1,62}$/i.test(rawName);

  if (!validName || !apiKey) {
    return res.status(503).json({
      configured: false,
      code: 'TURN_NOT_CONFIGURED',
      message: 'Set METERED_APP_NAME and METERED_TURN_API_KEY in Vercel.'
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const endpoint = 'https://' + rawName + '.metered.live/api/v1/turn/credentials?apiKey=' + encodeURIComponent(apiKey);
    const upstream = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal
    });
    const payload = await upstream.json().catch(() => null);
    const servers = Array.isArray(payload) ? payload : (Array.isArray(payload?.iceServers) ? payload.iceServers : []);
    const iceServers = servers.filter(server => {
      if (!server || typeof server !== 'object') return false;
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some(url => typeof url === 'string' && /^turns?:/i.test(url))
        && typeof server.username === 'string'
        && typeof server.credential === 'string';
    });
    if (!upstream.ok || !iceServers.length) {
      console.error('Metered TURN credential request failed:', upstream.status);
      return res.status(502).json({ configured: false, code: 'TURN_PROVIDER_ERROR' });
    }
    return res.status(200).json({ configured: true, iceServers });
  } catch (error) {
    console.error('Metered TURN credential request failed:', error?.name || 'unknown');
    return res.status(502).json({ configured: false, code: 'TURN_PROVIDER_UNAVAILABLE' });
  } finally {
    clearTimeout(timeout);
  }
};
