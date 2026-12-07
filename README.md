# TG Scanner — Hugging Face edition

## Deploy on Render
- Runtime: Node
- Root Directory: blank
- Build Command: `npm install`
- Start Command: `npm start`
- Add environment variable `HF_TOKEN` with your Hugging Face access token. Never put the token in GitHub or browser code.
- Optional `HF_MODELS`: comma-separated model IDs. The default order tries DeepSeek first, then GPT-OSS, then Qwen. Each model is routed by Hugging Face Inference Providers.

## Notes
- Hugging Face Inference Providers routes requests to providers serving the selected model. Provider availability, pricing, account credits and rate limits can vary. This does not guarantee unlimited or always-free usage.
- The server falls back to the next configured model when a request fails.
- Telegram fetching uses public `t.me/...?...embed=1` pages only. It does not log in to Telegram or access private groups.
- `GET /api/status` reports whether a token is configured; it never returns the token.
- Node.js 18 or newer is required.
