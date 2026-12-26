# Production deployment

1. DNS: server IP-তে domain-এর A/AAAA record দিন।
2. Server-এ Docker এবং Docker Compose চালু করুন।
3. Project copy করে environment value দিন:

```bash
PUBLIC_DOMAIN=manual.example.com
API_RATE_LIMIT=60
```

4. TLS সহ চালু করুন:

```bash
docker compose up -d --build
docker compose ps
curl -f https://manual.example.com/api/health
```

`Caddy` domain-এর TLS certificate স্বয়ংক্রিয়ভাবে provision করবে। Domain ও server set হওয়া পর্যন্ত `PUBLIC_DOMAIN=manual.localhost` ব্যবহার করা যাবে।
