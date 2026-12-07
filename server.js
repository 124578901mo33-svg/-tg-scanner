const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

// ===== ZAI SDK (برای بسط کلمات، تحلیل، ترجمه) =====
let _zai = null;
async function getZAI() {
  if (!_zai) {
    try {
      const ZAI = (await import('z-ai-web-dev-sdk')).default;
      let config = null;
      const configPaths = [
        path.join(process.cwd(), '.z-ai-config'),
        path.join(require('os').homedir(), '.z-ai-config'),
        '/etc/.z-ai-config',
      ];
      for (const cp of configPaths) {
        try { config = JSON.parse(fs.readFileSync(cp, 'utf-8')); break; } catch {}
      }
      if (!config) {
        config = {
          baseUrl: 'https://internal-api.z.ai/v1', apiKey: 'Z.ai',
          chatId: process.env.ZAI_CHAT_ID || '',
          diskRetire: true, stage: 'default',
          token: 'process.env.ZAI_TOKEN || ''',
          userId: process.env.ZAI_USER_ID || '',
        };
      }
      try { _zai = await ZAI.create(); } catch { _zai = new ZAI(config); }
    } catch (e) { console.error(`ZAI init: ${e.message}`); throw e; }
  }
  return _zai;
}

// ===== HTML Entity Decoder =====
function decodeHtml(text) {
  if (!text) return '';
  text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<\/div>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = text.replace(/&#(\d+);/g, (m, c) => { try { return String.fromCodePoint(parseInt(c)); } catch { return ''; } });
  text = text.replace(/&#x([0-9a-fA-F]+);/g, (m, c) => { try { return String.fromCodePoint(parseInt(c, 16)); } catch { return ''; } });
  const e = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'",'&nbsp;':' '};
  for (const [k, v] of Object.entries(e)) text = text.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), v);
  return text;
}

// ===== Persian/Arabic Normalizer — دقت ۱۰۰٪ =====
function normalizePersian(text) {
  if (!text) return '';
  return text.normalize('NFKC')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff]/g, '')     // zero-width chars (ZWNJ, ZWJ, BOM)
    .replace(/\u0640/g, '')                                  // tatweel (ـ)
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')     // Arabic diacritics (harakat)
    .replace(/\u064a/g, '\u06cc')                            // Arabic Yeh (ي) → Persian Yeh (ی)
    .replace(/\u0643/g, '\u06a9')                            // Arabic Kaf (ك) → Persian Keheh (ک)
    .replace(/\u0629/g, '\u0647')                            // Teh Marbuta (ة) → Heh (ه)
    .replace(/\u0671/g, '\u0627')                            // Alef Wasla → Alef
    .replace(/\u0623/g, '\u0627')                            // Alef with Hamza above → Alef
    .replace(/\u0625/g, '\u0627')                            // Alef with Hamza below → Alef
    .replace(/\u0624/g, '\u0648')                            // Waw with Hamza → Waw
    .replace(/\u0626/g, '\u06cc')                            // Yeh with Hamza → Yeh
    .replace(/\u06c0/g, '\u0647')                            // Heh with Hamza → Heh
    .replace(/\u0649/g, '\u06cc')                            // Alef Maqsura → Yeh
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ') // normalize spaces
    .replace(/[ \t]+/g, ' ').trim();
}

// ===== Helpers for parsing AI response =====
function flattenArray(arr) {
  const r = [];
  for (const i of arr) { if (Array.isArray(i)) r.push(...flattenArray(i)); else if (typeof i === 'string') r.push(i); else if (typeof i === 'object' && i) r.push(...extractAllStrings(i)); }
  return r;
}
function extractAllStrings(obj) {
  const r = [];
  if (typeof obj === 'string') r.push(obj);
  else if (Array.isArray(obj)) for (const i of obj) r.push(...extractAllStrings(i));
  else if (typeof obj === 'object' && obj) for (const k of Object.keys(obj)) { const v = obj[k]; if (typeof v === 'string') r.push(v); else r.push(...extractAllStrings(v)); }
  return r;
}

// ===== HTTP Server =====
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // ===== Expand Keywords with AI =====
  if (req.url === '/api/expand-keywords' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 200000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { keywords } = JSON.parse(body);
        if (!keywords || !Array.isArray(keywords)) { res.writeHead(400, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'keywords required'})); return; }
        const zai = await getZAI();
        const response = await zai.chat.completions.create({
          messages: [
            { role: 'system', content: 'Return a short JSON array of max 40 strings. No markdown. Close with ].' },
            { role: 'user', content: `Expand for multilingual search: ${JSON.stringify(keywords)}\nInclude EN/RU/FA/AR translations, synonyms, brands, top 5 phrases. Max 40 items. Flat JSON array only.` },
          ],
        });
        let content = response.choices?.[0]?.message?.content || '[]';
        content = content.replace(/```json\s*/g, '').replace(/```/g, '').trim();
        if (content.length > 3000) { const t = content.substring(0, 3000); const lc = t.lastIndexOf(','); content = lc > 0 ? t.substring(0, lc) + ']' : '[]'; }
        if (content.includes('[') && !content.includes(']')) { const lq = content.lastIndexOf('"'); if (lq > 0) content = content.substring(0, lq + 1) + ']'; }
        let expanded = [];
        try { const m = content.match(/\[[\s\S]*\]/); if (m) { const p = JSON.parse(m[0]); expanded = Array.isArray(p) ? flattenArray(p) : extractAllStrings(p); } } catch {
          const s = content.match(/"([^"]+)"/g); if (s) expanded = s.map(x => x.replace(/"/g, '')).filter(x => x.length > 0 && x.length < 100);
        }
        if (expanded.length > 50) expanded = expanded.slice(0, 50);
        expanded = [...new Set([...keywords, ...expanded])];
        expanded = expanded.map(k => normalizePersian(String(k))).filter(k => k.length > 0);
        expanded = [...new Set(expanded)];
        res.writeHead(200, {'Content-Type':'application/json'});
        res.end(JSON.stringify({ original: keywords, expanded, added: expanded.length - keywords.length }));
      } catch (e) { res.writeHead(500, {'Content-Type':'application/json'}); res.end(JSON.stringify({ error: e.message })); }
    });
    return;
  }

  // ===== Analyze Results with AI =====
  if (req.url === '/api/analyze' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 200000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { messages, keywords, group } = JSON.parse(body);
        if (!messages || !messages.length) { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify({ analysis: 'پیامی برای تحلیل نیست.' })); return; }
        const zai = await getZAI();
        const mt = messages.slice(0, 30).map((m, i) => `[${i+1}] ${m.date}\n${m.text.substring(0, 200)}`).join('\n\n');
        const r = await zai.chat.completions.create({ messages: [{ role: 'user', content: `پیام‌های یافت‌شده در @${group} با کلمات ${JSON.stringify(keywords)}:\n${mt}\n\nتحلیل کن: موضوعات، خدمات، تکنیسین فعال؟ خلاصه به فارسی.` }] });
        res.writeHead(200, {'Content-Type':'application/json'});
        res.end(JSON.stringify({ analysis: r.choices?.[0]?.message?.content || '' }));
      } catch (e) { res.writeHead(500, {'Content-Type':'application/json'}); res.end(JSON.stringify({ error: e.message })); }
    });
    return;
  }

  // ===== Translate message to Persian =====
  if (req.url === '/api/translate' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 200000) req.destroy(); });
    req.on('end', async () => {
      try {
        const { text } = JSON.parse(body);
        if (!text || text.length < 5) { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify({translation:''})); return; }
        const zai = await getZAI();
        const r = await zai.chat.completions.create({
          messages: [
            { role: 'system', content: 'تو یک مترجم هستی. متن را به فارسی ترجمه کن. فقط ترجمه را برگردان، هیچ توضیحی نده.' },
            { role: 'user', content: `متن زیر را به فارسی ترجمه کن:\n\n${text.substring(0, 500)}` },
          ],
        });
        res.writeHead(200, {'Content-Type':'application/json'});
        res.end(JSON.stringify({ translation: r.choices?.[0]?.message?.content || '' }));
      } catch (e) { res.writeHead(500, {'Content-Type':'application/json'}); res.end(JSON.stringify({ error: e.message })); }
    });
    return;
  }

  // ===== FAST Message Proxy — minimal JSON response =====
  if (req.url.startsWith('/api/message')) {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const group = url.searchParams.get('group');
    const id = parseInt(url.searchParams.get('id'));
    
    if (!group || !id) { res.writeHead(400, {'Content-Type':'application/json'}); res.end(JSON.stringify({f:0})); return; }

    try {
      const resp = await fetch(`https://t.me/${group}/${id}?embed=1`, {
        signal: AbortSignal.timeout(10000),
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36', 'Accept-Language': 'ru,en;q=0.9' },
      });
      if (resp.status !== 200) { res.writeHead(200, {'Content-Type':'application/json'}); res.end('{"f":0}'); return; }
      const html = await resp.text();
      if (html.includes('Post not found')) { res.writeHead(200, {'Content-Type':'application/json'}); res.end('{"f":0}'); return; }
      
      // استخراج متن — فقط با regex ساده (بدون لینک و تاریخ)
      const tm = html.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
      const dm = html.match(/datetime="([^"]+)"/);
      let raw = tm ? decodeHtml(tm[1]) : '';
      let norm = normalizePersian(raw);
      
      // JSON فشرده با کلیدهای کوتاه
      const payload = JSON.stringify({
        f: 1,                // found
        t: norm,             // normalized text
        r: raw.substring(0, 300),  // raw text (truncated)
        d: dm ? dm[1] : '',  // date
        i: id,
      });
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(payload);
    } catch (e) {
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end('{"f":0}');
    }
    return;
  }

  // ===== Static Files =====
  let fp = req.url === '/' ? '/index.html' : req.url;
  fp = path.join(__dirname, 'public', fp.split('?')[0]);
  if (!fp.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, {'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream'});
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', () => { console.log(`TG Scanner running on port ${PORT}`); });