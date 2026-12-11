# Contract: install settings

The only interface an operator touches. Both are environment variables of
the **app** container, read at run time (Nuxt maps `NUXT_PUBLIC_*` onto
`runtimeConfig.public` when the server starts); neither is a build argument.

| Variable | Example | Meaning |
|---|---|---|
| `NUXT_PUBLIC_ANALYTICS_HOST` | `https://analytics.example.com` | where events go; the analytics service's ingest address |
| `NUXT_PUBLIC_ANALYTICS_KEY` | `phc_…` | the analytics project's public ingest key |

- Both set and valid → analytics on. Either missing or invalid → off: no
  script, no request, no banner (FR-001).
- Both are public: they reach every browser. The ingest key can only write
  events; a personal or read key must never be put here (FR-002).
- The analytics project must have cookieless tracking enabled on its side;
  without it the service drops the cookieless events (research R2).
- Neither has a default in the repository, the image or `k8s/` files. The
  public install sets them from a cluster secret, the same way
  `NUXT_PUBLIC_SENTRY_DSN` is set:

```yaml
- name: NUXT_PUBLIC_ANALYTICS_HOST
  valueFrom: { secretKeyRef: { name: ranch-analytics, key: HOST, optional: true } }
- name: NUXT_PUBLIC_ANALYTICS_KEY
  valueFrom: { secretKeyRef: { name: ranch-analytics, key: APP_KEY, optional: true } }
```

`optional: true`: a cluster without the secret starts with analytics off.

The admin console reads neither (out of scope, spec Assumptions).
