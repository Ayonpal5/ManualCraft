# Website Manual & SOP Generator

Public, any-website manual/SOP generator with automatic screenshots and Bengali-safe PDF/DOCX export.

## Production features

- Public HTML scanning with same-origin page crawling
- Browser-render fallback for anti-bot/SPA pages
- Up to 12 public pages per scan
- Unlimited screenshots for every generated section
- Markdown, DOCX and PDF downloads
- Noto Bengali font in PDF export
- SSRF/private-network protection
- API rate limiting and 5-minute scan cache
- Shared browser pool and screenshot cache
- Docker deployment, health check and graceful shutdown
- AI chat add/edit/remove actions with Undo
- Heading-only AI manual creation: headings and points create a complete manual while preserving that structure

## Run locally

```powershell
npm install
npm start
```

Open `http://localhost:3000`.

## Docker

```powershell
docker build -t website-manual-generator .
docker run --rm -p 3000:3000 website-manual-generator
```

Open `http://localhost:3000/api/health`.

## Environment variables

- `PORT`: server port (default `3000`)
- `API_RATE_LIMIT`: requests per IP per minute (default `60`)
- `PUPPETEER_EXECUTABLE_PATH`: optional Chrome/Chromium executable
- `TRUST_PROXY`: set `1` only when deployed behind a trusted proxy/load balancer
- `NODE_ENV=production`: production mode
- `AI_PROVIDER`: optional `openai` or `anthropic`
- `AI_API_KEY`: optional AI provider API key
- `AI_MODEL`: optional model name
- `AI_BASE_URL`: optional OpenAI-compatible API base URL

## Deployment

Deploy with the included `Dockerfile` or `render.yaml`. The health endpoint is `/api/health`.

For a VPS with Docker and a domain, use `compose.yml`, `Caddyfile`, and `DEPLOYMENT.md`. Caddy provides automatic HTTPS.

## Git hosting

- **Vercel:** import the Git repository. `vercel.json` and `api/index.js` are included. Set AI environment variables if needed.
- **Netlify:** import the Git repository. `netlify.toml` and `netlify/functions/api.js` are included.
- **GitHub Pages:** only static export mode works without server APIs. This app requires Node/serverless runtime for scanning, screenshots and exports.
- **Render/Railway/Fly/VPS:** recommended for full unlimited server-side screenshots. Use Docker or `npm start`.

Login/paywall/private content requires authenticated browser access and is intentionally not bypassed. Public pages only.
