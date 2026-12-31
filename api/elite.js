import crypto from 'node:crypto';

const WORD_RE = /^[A-Z]{2,15}$/;
const MAX_BATCH = 100;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function supabaseHeaders(key, extra = {}) {
  const headers = {
    apikey: key,
    Accept: 'application/json',
    ...extra,
  };
  // Legacy service_role JWT keys require Authorization: Bearer;
  // modern sb_secret_ keys authenticate via apikey header directly.
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function timingSafeMatch(input, expected) {
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(String(expected || '')).digest();
  return crypto.timingSafeEqual(a, b);
}

async function readJsonBody(req) {
  if (req && req.body && typeof req.body === 'object') return req.body;
  if (req && typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') return {};
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    if (Buffer.concat(chunks).length > 65536) break;
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function getQueryWord(req) {
  if (req.query && typeof req.query.word === 'string') return req.query.word;
  try {
    const u = new URL(req.url || '/', 'http://localhost');
    return u.searchParams.get('word') || '';
  } catch {
    return '';
  }
}

function normalizeWords(input) {
  const rawList = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,;]+/) : [];
  const seen = new Set();
  const valid = [];
  for (const item of rawList) {
    const w = String(item || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (WORD_RE.test(w) && !seen.has(w)) {
      seen.add(w);
      valid.push(w);
      if (valid.length >= MAX_BATCH) break;
    }
  }
  return valid;
}

export default async function handler(req, res) {
  const supabaseUrl = (process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/i, '');
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const elitePin = (process.env.ELITE_PIN || '').trim();

  if (!supabaseUrl || !supabaseKey) {
    return sendJson(res, 503, { error: 'Supabase is not configured.' });
  }

  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    try {
      const r = await fetch(
        `${supabaseUrl}/rest/v1/elite_words?select=word,created_at&order=created_at.desc`,
        { headers: supabaseHeaders(supabaseKey) },
      );
      if (!r.ok) {
        const detail = await r.text();
        return sendJson(res, 502, { error: 'Failed to load words from Supabase.', detail: detail.slice(0, 200) });
      }
      const rows = await r.json();
      return sendJson(res, 200, { words: Array.isArray(rows) ? rows : [] });
    } catch (err) {
      return sendJson(res, 502, { error: 'Database connection error.' });
    }
  }

  if (method === 'POST' || method === 'DELETE') {
    if (!elitePin) {
      return sendJson(res, 503, { error: 'ELITE_PIN is not configured.' });
    }
    const providedPin = String(req.headers['x-elite-pin'] || '').trim();
    if (!providedPin || !timingSafeMatch(providedPin, elitePin)) {
      return sendJson(res, 401, { error: 'Invalid PIN.' });
    }
  }

  if (method === 'POST') {
    const body = await readJsonBody(req);
    if (body && body.action === 'verify') {
      return sendJson(res, 200, { ok: true });
    }

    const words = normalizeWords(body.words ?? body.word);
    if (!words.length) {
      return sendJson(res, 400, { error: 'No valid words provided.' });
    }

    try {
      const r = await fetch(
        `${supabaseUrl}/rest/v1/elite_words?on_conflict=word`,
        {
          method: 'POST',
          headers: supabaseHeaders(supabaseKey, {
            'Content-Type': 'application/json',
            Prefer: 'resolution=ignore-duplicates,return=representation',
          }),
          body: JSON.stringify(words.map((word) => ({ word }))),
        },
      );
      if (!r.ok) {
        const detail = await r.text();
        return sendJson(res, 502, { error: 'Failed to save words to Supabase.', detail: detail.slice(0, 200) });
      }
      const added = await r.json();
      return sendJson(res, 200, { added: Array.isArray(added) ? added : [] });
    } catch {
      return sendJson(res, 502, { error: 'Database write error.' });
    }
  }

  if (method === 'DELETE') {
    let rawWord = getQueryWord(req);
    if (!rawWord) {
      const body = await readJsonBody(req);
      rawWord = (body && body.word) || '';
    }
    const word = String(rawWord).trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (!WORD_RE.test(word)) {
      return sendJson(res, 400, { error: 'Invalid word.' });
    }

    try {
      const r = await fetch(
        `${supabaseUrl}/rest/v1/elite_words?word=eq.${encodeURIComponent(word)}`,
        {
          method: 'DELETE',
          headers: supabaseHeaders(supabaseKey),
        },
      );
      if (!r.ok) {
        const detail = await r.text();
        return sendJson(res, 502, { error: 'Failed to delete word.', detail: detail.slice(0, 200) });
      }
      return sendJson(res, 200, { deleted: word });
    } catch {
      return sendJson(res, 502, { error: 'Database delete error.' });
    }
  }

  res.writeHead(405, { Allow: 'GET, POST, DELETE' });
  res.end('Method Not Allowed');
}
