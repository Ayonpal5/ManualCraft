# Production deployment

1. DNS: server IP-তে domain-এর A/AAAA record দিন।
2. Server-এ Docker এবং Docker Compose চালু করুন।
3. Project copy করে environment value দিন:

```bash
PUBLIC_DOMAIN=manual.example.com
API_RATE_LIMIT=60
```

For detailed, task-specific manuals, set `AI_PROVIDER`, `AI_API_KEY`, and optionally `AI_MODEL` in the hosting environment or secret manager. Scanned public-page content is sent to that configured provider. Without an AI key, the tool creates a factual guide from page content and visible controls rather than inventing a workflow. Never commit a real API key.

The AI Content Editor uses the configured provider for flexible natural-language edits. Without an AI key, it supports basic section/line edits and section-scoped image add/remove requests. JPEG and PNG uploads are limited to 5 MB; image URLs must be public HTTP/HTTPS URLs and are downloaded and size-checked by the server.

The scanner follows up to 12 readable pages on the starting URL's origin. It rejects login pages and pages without enough real text/UI evidence instead of generating placeholder procedures, and it never clicks controls or submits forms. No crawler can guarantee access to every site's private, CAPTCHA/MFA-protected, or anti-bot content.

For login-required sites, use the Chrome extension after logging in yourself. It reads the browser-rendered pages locally and does not collect or send passwords/cookies or private page content to the hosted API or AI provider. CAPTCHA, MFA, SSO, anti-bot restrictions, and inaccessible pages still require manual handling; the scan reports pages it cannot read.

4. TLS সহ চালু করুন:

```bash
docker compose up -d --build
docker compose ps
curl -f https://manual.example.com/api/health
```

`Caddy` domain-এর TLS certificate স্বয়ংক্রিয়ভাবে provision করবে। Domain ও server set হওয়া পর্যন্ত `PUBLIC_DOMAIN=manual.localhost` ব্যবহার করা যাবে।
