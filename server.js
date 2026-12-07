const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const HF_TOKEN = process.env.HF_TOKEN || '';
const DEFAULT_MODELS = [
  'deepseek-ai/DeepSeek-V4.1-Flash:cheapest',
  'openai/gpt-oss-120b:cheapest',
  'Qwen/Qwen3-Next-80B-A3B-Instruct:cheapest'
];
const HF_MODELS = (process.env.HF_MODELS || DEFAULT_MODELS.join(','))
  .split(',').map(x => x.trim()).filter(Boolean);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function send(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function readBody(req, max = 200000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > max) {
        reject(new Error('درخواست بیش از حد بزرگ است.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { reject(new Error('فرمت درخواست معتبر نیست.')); }
    });
    req.on('error', reject);
  });
}
async function askAI(messages, maxTokens = 700) {
  if (!HF_TOKEN) throw new Error('کلید HF_TOKEN در تنظیمات Render وارد نشده است.');
  let lastError = '';
  for (const model of HF_MODELS) {
    try {
      const response = await fetch('https://router.huggingface.co/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${HF_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          temperature: 0.3
        }),
        signal: AbortSignal.timeout(60000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        lastError = `${model}: ${data.error?.message || data.error || response.status}`;
        continue;
      }
      const content = data.choices?.[0]?.message?.content;
      if (typeof content === 'string' && content.trim()) return content.trim();
      lastError = `${model}: پاسخ خالی دریافت شد`;
    } catch (e) {
      lastError = `${model}: ${e.message}`;
    }
  }
  throw new Error(`همه مدل‌های تنظیم‌شده ناموفق بودند. ${lastError}`);
}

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
function normalizePersian(text) {
  if (!text) return '';
  return text.normalize('NFKC')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')
    .replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647').replace(/\u0671/g, '\u0627')
    .replace(/\u0623/g, '\u0627').replace(/\u0625/g, '\u0627')
    .replace(/\u0624/g, '\u0648').replace(/\u0626/g, '\u06cc')
    .replace(/\u06c0/g, '\u0647').replace(/\u0649/g, '\u06cc')
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[ \t]+/g, ' ').trim();
}
function flattenArray(arr) {
  const r = [];
  for (const i of arr) {
    if (Array.isArray(i)) r.push(...flattenArray(i));
    else if (typeof i === 'string') r.push(i);
    else if (typeof i === 'object' && i) r.push(...extractAllStrings(i));
  }
  return r;
}
function extractAllStrings(obj) {
  const r = [];
  if (typeof obj === 'string') r.push(obj);
  else if (Array.isArray(obj)) for (const i of obj) r.push(...extractAllStrings(i));
  else if (typeof obj === 'object' && obj) for (const v of Object.values(obj)) r.push(...extractAllStrings(v));
  return r;
}

const server = http.createServer(async (req, res) => {
  const allowed = process.env.ALLOWED_ORIGIN;
  res.setHeader('Access-Control-Allow-Origin', allowed || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (req.url === '/api/status' && req.method === 'GET') {
    return send(res, 200, {aiReady: !!HF_TOKEN, provider: 'Hugging Face Inference Providers', models: HF_MODELS});
  }

  if (req.url === '/api/expand-keywords' && req.method === 'POST') {
    try {
      const {keywords} = await readBody(req);
      if (!Array.isArray(keywords) || !keywords.length) return send(res, 400, {error:'keywords required'});
      const answer = await askAI([
        {role:'system', content:'Return only a valid JSON array of up to 40 short strings. No markdown.'},
        {role:'user', content:`Expand these multilingual search keywords: ${JSON.stringify(keywords)}. Include English, Russian, Persian and Arabic translations, synonyms and relevant phrases. Return a flat JSON array only.`}
      ], 500);
      let expanded = [];
      const match = answer.match(/\[[\s\S]*\]/);
      if (match) {
        try { const parsed = JSON.parse(match[0]); expanded = Array.isArray(parsed) ? flattenArray(parsed) : extractAllStrings(parsed); } catch {}
      }
      if (!expanded.length) expanded = (answer.match(/"([^"]+)"/g) || []).map(x => x.slice(1,-1));
      expanded = [...new Set([...keywords, ...expanded].map(x => normalizePersian(String(x))).filter(Boolean))].slice(0,50);
      return send(res, 200, {original:keywords, expanded, added:Math.max(0, expanded.length-keywords.length)});
    } catch(e) { return send(res, 502, {error:e.message}); }
  }

  if (req.url === '/api/analyze' && req.method === 'POST') {
    try {
      const {messages, keywords, group} = await readBody(req);
      if (!messages || !messages.length) return send(res, 200, {analysis:'پیامی برای تحلیل نیست.'});
      const mt = messages.slice(0,30).map((m,i)=>`[${i+1}] ${m.date || ''}\n${String(m.text || '').substring(0,500)}`).join('\n\n');
      const analysis = await askAI([{role:'user',content:`پیام‌های یافت‌شده در @${group || ''} با کلمات ${JSON.stringify(keywords || [])}:\n${mt}\n\nتحلیل کن: موضوعات، خدمات، افراد یا تکنسین‌های فعال و خلاصهٔ کاربردی به فارسی.`}], 900);
      return send(res, 200, {analysis});
    } catch(e) { return send(res, 502, {error:e.message}); }
  }

  if (req.url === '/api/translate' && req.method === 'POST') {
    try {
      const {text} = await readBody(req);
      if (!text || text.length < 5) return send(res, 200, {translation:''});
      const translation = await askAI([
        {role:'system',content:'تو یک مترجم هستی. متن را به فارسی ترجمه کن. فقط ترجمه را برگردان، هیچ توضیحی نده.'},
        {role:'user',content:`متن زیر را به فارسی ترجمه کن:\n\n${String(text).substring(0,2000)}`}
      ], 700);
      return send(res, 200, {translation});
    } catch(e) { return send(res, 502, {error:e.message}); }
  }

  if (req.url.startsWith('/api/message') && req.method === 'GET') {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const group = url.searchParams.get('group');
    const id = parseInt(url.searchParams.get('id'),10);
    if (!group || !Number.isInteger(id) || id <= 0) return send(res,400,{f:0});
    try {
      const resp = await fetch(`https://t.me/${encodeURIComponent(group)}/${id}?embed=1`, {
        signal: AbortSignal.timeout(10000),
        headers: {'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36','Accept-Language':'ru,en;q=0.9'}
      });
      if (!resp.ok) return send(res,200,{f:0});
      const html = await resp.text();
      if (html.includes('Post not found')) return send(res,200,{f:0});
      const tm = html.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
      const dm = html.match(/datetime="([^"]+)"/);
      const raw = tm ? decodeHtml(tm[1]) : '';
      return send(res,200,{f:1,t:normalizePersian(raw),r:raw.substring(0,300),d:dm?dm[1]:'',i:id});
    } catch { return send(res,200,{f:0}); }
  }

  const pathname = new URL(req.url, `http://localhost:${PORT}`).pathname;
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(__dirname, '.' + safePath);
  if (!filePath.startsWith(path.resolve(__dirname) + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err,data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, {'Content-Type':MIME[path.extname(filePath)] || 'application/octet-stream'});
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TG Scanner running on port ${PORT}; HF token: ${HF_TOKEN ? 'configured' : 'missing'}`);
});
