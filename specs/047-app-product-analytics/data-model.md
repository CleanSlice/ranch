# Data model: product analytics for the app console

Nothing here is stored by Ranch's API or database. Every entity lives in the
browser or in the install's run-time settings; the analytics service is the
only place events are kept.

## AnalyticsSettings (install, run time)

Read once on the client from `runtimeConfig.public`.

| Field | Source | Default | Rule |
|---|---|---|---|
| `analyticsHost` | `NUXT_PUBLIC_ANALYTICS_HOST` | `''` | absolute `https://` URL (or `http://localhost…` in dev); trailing slash removed; anything else counts as empty |
| `analyticsKey` | `NUXT_PUBLIC_ANALYTICS_KEY` | `''` | the project's public ingest key; must start with `phc_`, otherwise counts as empty |

**Derived**: `enabled = host !== '' && key !== ''`. One of the two missing
means off (FR-001). Neither value is ever logged or shown.

## ConsentChoice (browser)

localStorage key `ranch.analytics.consent` (not account-scoped: it belongs to
the browser, not to a person, and survives sign-out and the account-key
sweep, which only removes `bridle:*` keys).

```text
{ "choice": "accepted" | "declined", "at": "<ISO-8601 UTC>", "v": 1 }
```

| State | Meaning | Stored identifier | Banner |
|---|---|---|---|
| `unset` (no key, or unreadable) | not asked yet | none, cookieless | shown |
| `accepted` | visitor allowed analytics | random id in the analytics SDK's own storage | hidden |
| `declined` | visitor refused | none, cookieless | hidden |

Transitions:

```text
unset ──accept──▶ accepted
unset ──decline─▶ declined
accepted ──withdraw (footer / profile)─▶ declined   (SDK storage cleared)
declined ──allow (footer / profile)───▶ accepted
```

- Storage blocked (private mode, policy): the state is `unset` for the page's
  life, the banner is shown, a choice applies to the current page only.
- `v` lets a later change of what is collected ask again: a stored choice with
  an older `v` reads as `unset`.

## Identity (browser, derived)

| Condition | `distinct_id` | Person properties |
|---|---|---|
| choice ≠ `accepted` | server-side daily hash (cookieless) | none |
| `accepted`, signed out | SDK's random id | none |
| `accepted`, signed in | `user.id` (opaque UUID) | `role` only |

On the signed-in id changing to `null` (sign-out) or to another id, the SDK's
identity is reset before the next event. The email and name on `IAuthUser`
never leave the auth store.

## PageView

Sent manually once per completed navigation on the client.

| Property | Value | Rule |
|---|---|---|
| `$current_url` | origin + cleaned path + kept query | see Path cleaning |
| `$pathname` | cleaned path, without the language prefix | `/agents/:id` |
| `$referrer` | external referrer as is; same-origin referrer cleaned like the URL | |
| `locale` | `en` \| `ru` | from the address prefix |
| `route` | the route's name without the locale suffix | e.g. `agents-id` |
| `utm_*` | from the query of the landing URL | only `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` |

### Path cleaning

1. Take the matched route's pattern, not the actual path (`/agents/:id`,
   `/chats/:id`). An unmatched address becomes `/:unknown`.
2. Remove the language prefix (`/ru`).
3. Drop the query string, except the five `utm_*` keys; drop the hash.
4. The same rules apply to `$referrer` when it is the console's own origin,
   and to every other URL-shaped property the SDK adds (`$initial_current_url`,
   `$initial_referrer`, `$pathname`, `$host` is kept).

## NamedEvent (catalogue)

The list is closed: `app/slices/analytics/domain/events.ts` is the only
definition; anything else is refused at compile time.

| Event | Fired when | Properties (all optional) |
|---|---|---|
| `signup_viewed` | the register page is shown | — |
| `signup_submitted` | the register form passes client validation and is sent | — |
| `signup_completed` | `register()` returned a session | — |
| `login_completed` | `login()` returned a session | — |
| `chat_started` | `bridle.startNewChat()` succeeded | — |
| `agent_created` | `agent.create()` returned an agent (always from a template: `templateId` is required) | — |
| `agent_shared` | `share.share()` returned a link (idempotent: a repeat counts again, read as "share opened") | — |
| `agent_pinned` | an agent was pinned (not unpinned) | — |

Property values are booleans or members of a fixed string union. No free
text, no ids.

## Excluded data (never sent)

Message text, agent names and instructions, template names, file names and
content, knowledge content, emails, names, user ids except as `distinct_id`
after consent, agent ids, chat ids, share tokens, any key. Session recordings,
autocapture, heatmaps and surveys are off in code.
