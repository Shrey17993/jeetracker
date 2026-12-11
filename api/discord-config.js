// Public Discord Activity configuration. Never return DISCORD_CLIENT_SECRET.
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ configured: false, error: 'Method not allowed' });
  }
  const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
  if (!/^[0-9]{16,22}$/.test(clientId)) {
    return res.status(200).json({ configured: false });
  }
  return res.status(200).json({ configured: true, clientId });
};
