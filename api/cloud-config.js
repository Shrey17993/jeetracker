// Public configuration endpoint for the JEE Tracker browser client.
// This deliberately returns ONLY the Supabase publishable key (or legacy anon key).
// Never put SUPABASE_SECRET_KEY / service_role credentials in this endpoint.
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ configured: false, error: 'Method not allowed' });
  }

  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = String(process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const validUrl = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url);
  const validKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key);

  if (!validUrl || !validKey) {
    return res.status(200).json({ configured: false });
  }

  // Publishable keys are intentionally public. Database isolation is enforced by RLS.
  const vapidPublicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const validVapidPublicKey = /^[A-Za-z0-9_-]{80,100}$/.test(vapidPublicKey);

  // This public key is derived from the same Supabase Vault JWK that signs notifications in the Edge Function.
  // The corresponding private key is never returned by this endpoint.
  return res.status(200).json({
    configured: true,
    url: url,
    key: key,
    vapidPublicKey: validVapidPublicKey ? vapidPublicKey : null
  });
};
