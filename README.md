# TG Scanner — Multi-model deployment

## Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Node 18 or newer is required.
- Upload the complete project structure, including `public/index.html`.

## AI providers
Set at least one environment variable in Render:
- `GEMINI_API_KEY`
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`

The server tries configured providers in order: Gemini, Groq, OpenRouter. Free tiers have limits and availability can change. No provider offers guaranteed unlimited free use.

Status endpoint: `/api/status`

## Telegram limitation
The scanner fetches public Telegram post embeds. It does not log in to Telegram and cannot access private groups or messages unavailable publicly.
