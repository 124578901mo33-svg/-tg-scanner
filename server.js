'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const providers = [
  {
    name: 'Gemini',
    key: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    async ask(messages, maxTokens) {
      const prompt = messages.map(m => `${m.role === 'system' ? 'Instructions' : 'User'}:\n${m.content}`).join('\n\n');
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${this.key}`, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({contents:[{parts:[{text:prompt}]}], generationConfig:{temperature:0.3,maxOutputTokens:maxTokens}}),
        signal: AbortSignal.timeout(60000)
      });
      const d = await r.json().catch(()=>({}));
      if (!r.ok) throw new Error(d.error?.message || `HTTP ${r.status}`);
      const out = d.candidates?.[0]?.content?.parts?.map(p=>p.text || '').join('');
      if (!out) throw new Error('پاسخ خالی از Gemini');
      return out.trim();
    }
  },
  {
    name: 'Groq',
    key: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    async ask(messages, maxTokens) { return openAIStyle(this, 'https://api.groq.com/openai/v1/chat/completions', messages, maxTokens); }
  },
  {
    name: 'OpenRouter',
    key: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
    async ask(messages, maxTokens) { return openAIStyle(this, 'https://openrouter.ai/api/v1/chat/completions', messages, maxTokens); }
  }
];

async function openAIStyle(p, url, messages, maxTokens) {
  const r = await fetch(url, {
    method:'POST',
    headers:{'Authorization':`Bearer ${p.key}`,'Content-Type':'application/json','HTTP-Referer':process.env.APP_URL || 'https://tg-scanner-1.onrender.com','X-Title':'TG Scanner'},
    body:JSON.stringify({model:p.model,messages,max_tokens:maxTokens,temperature:0.3}),
    signal:AbortSignal.timeout(60000)
  });
  const d = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(d.error?.message || `HTTP ${r.status}`);
  const out = d.choices?.[0]?.message?.content;
  if (typeof out !== 'string' || !out.trim()) throw new Error('پاسخ خالی دریافت شد');
  return out.trim();
}

async function askAI(messages, maxTokens=700) {
  const ready = providers.filter(p => p.key);
  if (!ready.length) throw new Error('هیچ کلید هوش مصنوعی تنظیم نشده است. در Render یکی از GEMINI_API_KEY یا GROQ_API_KEY یا OPENROUTER_API_KEY را اضافه کنید.');
  const failures = [];
  for (const p of ready) {
    try {
      const answer = await p.ask(messages, maxTokens);
      console.log(`AI provider success: ${p.name}`);
      return answer;
    } catch(e) {
      failures.push(`${p.name}: ${e.message}`);
      console.error(`AI provider failed (${p.name}): ${e.message}`);
    }
  }
  throw new Error('تمام سرویس‌های هوش مصنوعی ناموفق بودند: ' + failures.join(' | '));
}
function send(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
function readBody(req, max=200000) {
  return new Promise((resolve,reject)=>{
    let body='';
    req.on('data',c=>{body+=c;if(body.length>max){reject(new Error('درخواست بیش از حد بزرگ است.'));req.destroy();}});
    req.on('end',()=>{try{resolve(JSON.parse(body||'{}'));}catch{reject(new Error('فرمت درخواست معتبر نیست.'));}});
    req.on('error',reject);
  });
}
function decodeHtml(t) {
  if (!t) return '';
  t=t.replace(/<br\s*\/?>/gi,'\n').replace(/<\/p>/gi,'\n').replace(/<\/div>/gi,'\n').replace(/<[^>]+>/g,'');
  const entities={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'",'&nbsp;':' '};
  for(const [k,v] of Object.entries(entities)) t=t.split(k).join(v);
  t=t.replace(/&#(\d+);/g,(_,n)=>{try{return String.fromCodePoint(+n)}catch{return ''}});
  return t.replace(/&#x([0-9a-f]+);/gi,(_,n)=>{try{return String.fromCodePoint(parseInt(n,16))}catch{return ''}});
}
function normalizePersian(t) {
  if(!t)return '';
  return String(t).normalize('NFKC').replace(/[\u200b\u200c\u200d\u2060\ufeff]/g,'').replace(/\u0640/g,'')
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed]/g,'').replace(/\u064a/g,'ی').replace(/\u0643/g,'ک')
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g,' ').replace(/[ \t]+/g,' ').trim();
}
function flattenStrings(x) {
  if(typeof x==='string') return [x];
  if(Array.isArray(x)) return x.flatMap(flattenStrings);
  if(x && typeof x==='object') return Object.values(x).flatMap(flattenStrings);
  return [];
}
const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.ico':'image/x-icon'};

const server=http.createServer(async(req,res)=>{
  const allowed=process.env.ALLOWED_ORIGIN;
  res.setHeader('Access-Control-Allow-Origin',allowed||'*');
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  const url=new URL(req.url,`http://localhost:${PORT}`);
  if(url.pathname==='/api/status' && req.method==='GET'){
    const configured=providers.filter(p=>p.key).map(p=>p.name);
    return send(res,200,{aiReady:configured.length>0,providers:providers.map(p=>({name:p.name,configured:!!p.key,model:p.model})),configured});
  }
  if(url.pathname==='/api/expand-keywords' && req.method==='POST'){
    try{
      const {keywords}=await readBody(req);
      if(!Array.isArray(keywords)||!keywords.length)return send(res,400,{error:'keywords required'});
      const answer=await askAI([{role:'system',content:'Return only a valid JSON array of up to 40 short strings. No markdown.'},{role:'user',content:`Expand these multilingual search keywords: ${JSON.stringify(keywords)}. Include English, Russian, Persian and Arabic translations, synonyms and relevant phrases. Return a flat JSON array only.`}],500);
      let expanded=[]; const match=answer.match(/\[[\s\S]*\]/);
      if(match){try{expanded=flattenStrings(JSON.parse(match[0]));}catch{}}
      if(!expanded.length)expanded=(answer.match(/"([^"]+)"/g)||[]).map(x=>x.slice(1,-1));
      expanded=[...new Set([...keywords,...expanded].map(x=>normalizePersian(x)).filter(Boolean))].slice(0,50);
      return send(res,200,{original:keywords,expanded,added:Math.max(0,expanded.length-keywords.length)});
    }catch(e){return send(res,502,{error:e.message});}
  }
  if(url.pathname==='/api/analyze' && req.method==='POST'){
    try{
      const {messages,keywords,group}=await readBody(req);
      if(!messages||!messages.length)return send(res,200,{analysis:'پیامی برای تحلیل نیست.'});
      const mt=messages.slice(0,30).map((m,i)=>`[${i+1}] ${m.date||''}\n${String(m.text||'').slice(0,500)}`).join('\n\n');
      const analysis=await askAI([{role:'user',content:`پیام‌های یافت‌شده در @${group||''} با کلمات ${JSON.stringify(keywords||[])}:\n${mt}\n\nتحلیل کن: موضوعات، خدمات، افراد یا تکنسین‌های فعال و خلاصهٔ کاربردی به فارسی.`}],900);
      return send(res,200,{analysis});
    }catch(e){return send(res,502,{error:e.message});}
  }
  if(url.pathname==='/api/translate' && req.method==='POST'){
    try{
      const {text}=await readBody(req);
      if(!text||text.length<5)return send(res,200,{translation:''});
      const translation=await askAI([{role:'system',content:'تو یک مترجم هستی. متن را به فارسی ترجمه کن. فقط ترجمه را برگردان، هیچ توضیحی نده.'},{role:'user',content:`متن زیر را به فارسی ترجمه کن:\n\n${String(text).slice(0,2000)}`}],700);
      return send(res,200,{translation});
    }catch(e){return send(res,502,{error:e.message});}
  }
  if(url.pathname==='/api/message' && req.method==='GET'){
    const group=url.searchParams.get('group'), id=parseInt(url.searchParams.get('id'),10);
    if(!group||!Number.isInteger(id)||id<=0)return send(res,400,{f:0});
    try{
      const r=await fetch(`https://t.me/${encodeURIComponent(group)}/${id}?embed=1`,{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Mozilla/5.0','Accept-Language':'ru,en;q=0.9'}});
      if(!r.ok)return send(res,200,{f:0});
      const html=await r.text(); if(html.includes('Post not found'))return send(res,200,{f:0});
      const tm=html.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/), dm=html.match(/datetime="([^"]+)"/);
      const raw=tm?decodeHtml(tm[1]):'';
      return send(res,200,{f:1,t:normalizePersian(raw),r:raw.slice(0,300),d:dm?dm[1]:'',i:id});
    }catch{return send(res,200,{f:0});}
  }
  const pathname=url.pathname;
  const rel=pathname==='/'?'/public/index.html':('/public'+pathname);
  const filePath=path.resolve(__dirname,'.'+rel);
  if(!filePath.startsWith(path.resolve(__dirname)+path.sep)){res.writeHead(403);return res.end('Forbidden');}
  fs.readFile(filePath,(err,data)=>{
    if(err){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});return res.end('404');}
    res.writeHead(200,{'Content-Type':MIME[path.extname(filePath)]||'application/octet-stream'});res.end(data);
  });
});
server.listen(PORT,'0.0.0.0',()=>console.log(`TG Scanner multi-model running on port ${PORT}; configured providers: ${providers.filter(p=>p.key).map(p=>p.name).join(', ')||'none'}`));
