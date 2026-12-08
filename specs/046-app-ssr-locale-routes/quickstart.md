# Quickstart: check RANCH-46 end to end

Proves the spec on a running app. The address rules are checked on a
production build: the dev server serves files and errors differently.

## Prerequisites

- A worktree on `feat/RANCH-46-app-ssr-locale-routes`, `bun install` done,
  `cd app && npx nuxt prepare`.
- The API on `http://localhost:3333` for the console flows (steps 5–6); steps
  1–4 need no API: the server-rendered pages fetch nothing from it on the
  server.

## 0. Unit tests and checks

```bash
cd app
bun test slices/setup/i18n slices/seo slices/user/auth
npx nuxt typecheck
cd ..
bun test scripts/route-check.test.ts
bun run route:check && bun run locale:check && bun run i18n:check
```

All pass; `route:check` prints nothing.

## 1. Build and start with a public address

```bash
cd app
bun run build
NUXT_PUBLIC_SITE_URL=https://ranch.example.com PORT=3046 node .output/server/index.mjs
```

## 2. The public pages without scripts (US1, SC-001)

```bash
B=http://localhost:3046
curl -s $B/install    | grep -o '<html[^>]*>'          # lang="en", one lang
curl -s $B/ru/install | grep -o '<html[^>]*>'          # lang="ru"
curl -s $B/ru/install | grep -c '<h1'                  # ≥ 1: the text is in the HTML
curl -s $B/ru/install | grep -oE '<link rel="(canonical|alternate)"[^>]*>'
curl -s $B/sitemap.xml
```

Expected: the head and the sitemap match [contracts/head.md](./contracts/head.md);
the Russian page body is Russian.

## 3. The root (FR-011)

```bash
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' $B/
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Accept-Language: ru-RU,ru;q=0.9' $B/
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Cookie: i18n_redirected=ru' $B/
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Cookie: i18n_redirected=en' -H 'Accept-Language: ru' $B/
curl -sI $B/ | grep -i '^vary'
```

Expected: `200`, `302 …/ru`, `302 …/ru`, `200`; `Vary` names `Cookie` and
`Accept-Language`. If the second and third answer `200` (detection running in
the browser only), research R2's fallback applies.

## 4. Every row of the address contract (US3, SC-004, SC-005)

```bash
for p in /en /en/install?x=1 /EN/install /install/ /ru/ /RU/install/ \
         /no-such-page /ru/no-such-page /de/install /ru/ru/install /en/en/install \
         /robots.txt /site.webmanifest /share?token=t /ru/share?token=t /agents /ru/agents; do
  printf '%-22s ' "$p"; curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$B$p"
done
curl -sI -X HEAD $B/install/ | head -1
```

Expected: each line as in [contracts/addresses.md](./contracts/addresses.md);
no 200 for the not-found rows; the HEAD line is `301`.

## 5. The console and the share page in a browser (US2, US5, SC-009)

With the API running and `API_URL` pointing at it, start the build again and,
with Playwright at 390 px and 1440 px:

1. Open `/ru`, switch to English: the address becomes `/`; switch back: `/ru`.
2. On `/ru/install`, click every link in the header and the page: every
   internal one stays under `/ru`.
3. Open `/ru/agents` signed out: lands on `/ru/login?redirect=/ru/agents`; sign
   in: back on `/ru/agents`, Russian.
4. Open an agent, a chat, share it; refresh on `/ru/chats/<id>`: same chat,
   signed in, no flash of the sign-in page.
5. Open the share link in a fresh tab of the same browser: the network panel
   shows no `/auth/refresh` call (CLEAN-239), also at `/ru/share?token=…`.
6. The console shows no error and no hydration warning on `/`, `/ru`,
   `/install`, `/ru/install`, `/login`, `/ru/login`.

## 6. Nothing personal in server HTML (FR-003, SC-010)

Signed in, save the page source of `/`, `/ru`, `/install`, `/login` (view-source,
not the live DOM) and search it for the account's name, e-mail and an agent's
name: no match.

## 7. A private install

Start without `NUXT_PUBLIC_SITE_URL`: every page in both languages carries
`noindex`, `/robots.txt` is `Disallow: /`, `/sitemap.xml` is 404 (FR-022).
