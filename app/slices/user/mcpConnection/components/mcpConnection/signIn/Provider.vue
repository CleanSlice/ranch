<script setup lang="ts">
import { useFormat } from '#common/composables/useFormat';
import {
  isMcpConnectionExpired,
  isReturnAddress,
  type IMcpConnectionData,
  type ISignInInspection,
  type ISignInRequest,
} from '#mcpConnection/domain';

/**
 * The consent page of the browser sign-in (RANCH-123). An MCP client sends
 * the person here with its request in the address; the page says who asks,
 * as whom and for how long, and sends the person back with their answer.
 *
 * One card, one view at a time:
 *  - `login`    nobody is signed in yet: sign in here, then the question;
 *  - `consent`  the question itself;
 *  - `limit`    the account holds as many connections as it may: remove one;
 *  - `done` / `denied`  the answer was given, the browser is on its way back;
 *  - `expired`, `bad`, `client`, `off`, `failed`  there is nothing to ask.
 *
 * What is true about the request is the API's to say, asked again with the
 * answer: this page only shows it.
 */
type View =
  | 'loading'
  | 'login'
  | 'consent'
  | 'limit'
  | 'done'
  | 'denied'
  | 'expired'
  | 'bad'
  | 'client'
  | 'off'
  | 'failed';

/** How long the answer stays on screen before the browser leaves. */
const LEAVE_AFTER_MS = 1600;
const EMAIL_PLACEHOLDER = 'alex.morgan@example.com';
const ROLE_KEYS: Record<string, string> = {
  Owner: 'role.owner',
  Admin: 'role.admin',
  User: 'role.user',
};

const route = useRoute();
const store = useMcpConnectionStore();
const auth = useAuthStore();
const format = useFormat();
const localePath = useLocalePath();
const { mine } = storeToRefs(store);
const { user, isAuthenticated } = storeToRefs(auth);

const param = (name: string): string | undefined => {
  const value = route.query[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
};
const request: ISignInRequest = {
  clientId: param('client_id'),
  redirectUri: param('redirect_uri'),
  codeChallenge: param('code_challenge'),
  codeChallengeMethod: param('code_challenge_method'),
  state: param('state'),
  resource: param('resource'),
  responseType: param('response_type'),
};

const view = ref<View>('loading');
const inspection = ref<ISignInInspection | null>(null);
const days = ref(90);
const busy = ref(false);
const failure = ref(false);
const redirectTo = ref<string | null>(null);
const until = ref<string | null>(null);
const email = ref('');
const password = ref('');
const loginFailed = ref(false);
let leaving: ReturnType<typeof setTimeout> | null = null;

const client = computed(() => inspection.value?.client ?? null);
const clientName = computed(() => client.value?.name ?? '');
const limit = computed(() => inspection.value?.limit ?? 20);
const terms = computed(() =>
  inspection.value?.terms.length ? inspection.value.terms : [30, 90, 365],
);
const full = computed(() => mine.value.length >= limit.value);
const wide = computed(() => view.value === 'consent');

const initialsOf = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

const clientInitials = computed(() => {
  const name = clientName.value.trim();
  if (!name) return '?';
  return name.includes(' ')
    ? initialsOf(name)
    : name.slice(0, 1).toUpperCase() + name.slice(1, 2).toLowerCase();
});
const ranchHost = computed(() =>
  import.meta.client ? window.location.host : '',
);
const returnHost = computed(() => {
  try {
    return new URL(client.value?.redirectUri ?? '').host;
  } catch {
    return '';
  }
});
const scene = computed<'open' | 'joined' | 'broken'>(() => {
  if (view.value === 'done') return 'joined';
  return ['denied', 'expired', 'bad', 'client', 'off', 'failed'].includes(
    view.value,
  )
    ? 'broken'
    : 'open';
});
const endsAt = computed(() => new Date(Date.now() + days.value * 86_400_000));

/** Up to three rows worth removing first: dead ones, then never used, then longest idle. */
const removable = computed(() => {
  const weight = (c: IMcpConnectionData) =>
    isMcpConnectionExpired(c) ? 0 : c.lastUsedAt === null ? 1 : 2;
  return [...mine.value]
    .sort(
      (a, b) =>
        weight(a) - weight(b) ||
        Date.parse(a.lastUsedAt ?? a.createdAt) -
          Date.parse(b.lastUsedAt ?? b.createdAt),
    )
    .slice(0, 3);
});

function show(found: ISignInInspection) {
  inspection.value = found;
  days.value = found.defaultDays;
  if (found.status === 'ok') return true;
  view.value =
    found.status === 'bad_redirect'
      ? 'bad'
      : found.status === 'bad_client'
        ? 'client'
        : found.status;
  return false;
}

/** The question, or the limit when there is no room for one more. */
async function ask() {
  await store.fetchMine();
  view.value = full.value ? 'limit' : 'consent';
}

/**
 * Inside another page's frame the question is never asked. The server
 * forbids framing this page's own document, but the console is one
 * application: a frame that loaded another of its pages could be walked
 * here without a new document, and a page drawn over the frame would get a
 * person to press "Allow" unseen. A frame it cannot look into counts too.
 */
function framed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

async function start() {
  if (framed()) {
    view.value = 'expired';
    return;
  }
  try {
    if (!show(await store.inspectSignIn(request))) return;
    if (isAuthenticated.value) await ask();
    else view.value = 'login';
  } catch {
    view.value = 'failed';
  }
}

async function answer(allow: boolean) {
  if (busy.value || framed()) return;
  busy.value = true;
  failure.value = false;
  try {
    const outcome = await store.decideSignIn(request, {
      allow,
      days: days.value,
    });
    if (outcome.status === 'limit') {
      await ask();
    } else if (outcome.status === 'refused') {
      show(outcome.inspection);
    } else {
      redirectTo.value = outcome.redirectTo;
      until.value = outcome.until;
      view.value = allow ? 'done' : 'denied';
      leaving = setTimeout(leave, LEAVE_AFTER_MS);
    }
  } catch {
    failure.value = true;
  } finally {
    busy.value = false;
  }
}

function leave() {
  if (leaving) clearTimeout(leaving);
  leaving = null;
  const to = redirectTo.value;
  if (to && isReturnAddress(to)) window.location.assign(to);
}

async function signIn() {
  if (busy.value) return;
  busy.value = true;
  loginFailed.value = false;
  try {
    await auth.login(email.value.trim(), password.value);
    password.value = '';
    await ask();
  } catch {
    loginFailed.value = true;
  } finally {
    busy.value = false;
  }
}

async function switchAccount() {
  await auth.logout();
  view.value = 'login';
}

async function remove(item: IMcpConnectionData) {
  failure.value = false;
  try {
    await store.revoke(item.id);
  } catch {
    failure.value = true;
  }
}

onMounted(start);
onBeforeUnmount(() => {
  if (leaving) clearTimeout(leaving);
});
</script>

<template>
  <div class="oa" :data-view="view" data-sign-in>
    <div class="oa__orbits" aria-hidden="true">
      <span class="oa__orbit oa__orbit--near" />
      <span class="oa__orbit oa__orbit--far" />
    </div>

    <div class="oa__wrap" :class="{ 'oa__wrap--wide': wide }">
      <NuxtLinkLocale to="/" class="oa__brand" :aria-label="$t('app_name')">
        <LandingBrandLogo variant="wordmark" :size="16" :label="null" />
      </NuxtLinkLocale>

      <main class="oa__card">
        <div :key="view" class="oa__view">
          <McpConnectionSignInScene
            :initials="clientInitials"
            :client-label="
              view === 'bad'
                ? $t('signin.scene_mismatch')
                : client?.local
                  ? $t('signin.this_computer_short')
                  : client?.host || $t('signin.scene_client')
            "
            :ranch-label="ranchHost"
            :state="scene"
            :alarm="view === 'bad'"
          />

          <!-- Reading the request -->
          <div v-if="view === 'loading'" role="status" class="oa__center">
            <h1 class="oa__title">{{ $t('signin.loading') }}</h1>
          </div>

          <!-- Sign in first -->
          <form v-else-if="view === 'login'" class="oa__form" @submit.prevent="signIn">
            <h1 class="oa__title">{{ $t('signin.login_title') }}</h1>
            <p class="oa__lead">{{ $t('signin.login_body', { client: clientName }) }}</p>
            <div class="oa__fields">
              <div>
                <label for="oa-mail" class="oa__label">{{ $t('signin.email') }}</label>
                <input
                  id="oa-mail"
                  v-model="email"
                  type="email"
                  required
                  autocomplete="username"
                  class="oa__input"
                  :placeholder="EMAIL_PLACEHOLDER"
                />
              </div>
              <div>
                <label for="oa-pass" class="oa__label">{{ $t('signin.password') }}</label>
                <input
                  id="oa-pass"
                  v-model="password"
                  type="password"
                  required
                  autocomplete="current-password"
                  class="oa__input"
                />
              </div>
              <p v-if="loginFailed" class="oa__error" role="alert">
                {{ $t('signin.login_failed') }}
              </p>
              <button type="submit" class="oa__btn oa__btn--primary" :aria-disabled="busy">
                {{ $t('signin.login_submit') }}
              </button>
            </div>
            <p class="oa__lead oa__lead--small">
              {{ $t('signin.first_time') }}
              <NuxtLinkLocale
                :to="{ path: '/register', query: { redirect: route.fullPath } }"
              >
                {{ $t('signin.create_account') }}
              </NuxtLinkLocale>
            </p>
          </form>

          <!-- The question -->
          <template v-else-if="view === 'consent' && client">
            <h1 class="oa__title oa__title--spaced">
              {{ $t('signin.consent_title', { client: client.name }) }}
            </h1>
            <div class="oa__grid">
              <div>
                <section class="oa__sec">
                  <h2>{{ $t('signin.who') }}</h2>
                  <dl class="oa__facts">
                    <dt>{{ $t('signin.name') }}</dt>
                    <dd>
                      <strong>{{ client.name }}</strong>
                      <span class="oa__hint">{{ $t('signin.name_note') }}</span>
                    </dd>
                    <dt>{{ $t('signin.returns_to') }}</dt>
                    <dd>
                      <strong>{{
                        client.local ? $t('signin.this_computer') : returnHost
                      }}</strong>
                      <span class="oa__mono">{{ client.redirectUri }}</span>
                    </dd>
                  </dl>
                  <div v-if="client.verified" class="oa__note oa__note--ok">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z" />
                    </svg>
                    <span>{{ $t('signin.verified', { host: client.host }) }}</span>
                  </div>
                  <div v-else-if="client.local" class="oa__note oa__note--warn">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 4l9 16H3zM12 10v4M12 17h.01" />
                    </svg>
                    <span>{{ $t('signin.unverified', { client: client.name }) }}</span>
                  </div>
                  <!-- Described on one site and sending the person to another:
                       neither checked nor local, so both hosts are named. -->
                  <div v-else class="oa__note oa__note--warn" data-other-host>
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 4l9 16H3zM12 10v4M12 17h.01" />
                    </svg>
                    <span>{{
                      $t('signin.other_host', {
                        client: client.name,
                        host: client.host,
                        back: returnHost,
                      })
                    }}</span>
                  </div>
                </section>

                <section class="oa__sec">
                  <h2>{{ $t('signin.as_whom') }}</h2>
                  <div class="oa__account">
                    <span class="oa__avatar" aria-hidden="true">
                      {{ initialsOf(user?.name ?? '') }}
                    </span>
                    <span class="oa__person">
                      <strong>
                        {{ user?.name
                        }}<template v-if="user && ROLE_KEYS[user.role]"
                          >, {{ $t(ROLE_KEYS[user.role]).toLowerCase() }}</template
                        >
                      </strong>
                      <span class="oa__hint">{{ user?.email }}</span>
                    </span>
                    <button
                      type="button"
                      class="oa__btn oa__btn--text oa__switch"
                      @click="switchAccount"
                    >
                      {{ $t('signin.switch') }}
                    </button>
                  </div>
                </section>
              </div>

              <div class="oa__col">
                <section class="oa__sec">
                  <h2>{{ $t('signin.what') }}</h2>
                  <p>{{ $t('signin.what_body', { client: client.name }) }}</p>
                </section>

                <section class="oa__sec oa__sec--last">
                  <h2 id="oa-term">{{ $t('signin.term') }}</h2>
                  <div role="group" aria-labelledby="oa-term" class="oa__terms">
                    <button
                      v-for="term in terms"
                      :key="term"
                      type="button"
                      class="oa__term"
                      :aria-pressed="term === days"
                      @click="days = term"
                    >
                      {{ $t('connect.days', { count: term }) }}
                    </button>
                  </div>
                  <p class="oa__after">
                    {{ $t('signin.until', { date: format.longDate(endsAt) }) }}
                    <NuxtLinkLocale to="/profile/connect">{{
                      $t('signin.manage')
                    }}</NuxtLinkLocale
                    >.
                  </p>
                </section>

                <p v-if="failure" class="oa__error" role="alert">
                  {{ $t('signin.failed_answer') }}
                </p>
                <div class="oa__act oa__act--bottom">
                  <button
                    type="button"
                    class="oa__btn oa__btn--ghost"
                    :aria-disabled="busy"
                    @click="answer(false)"
                  >
                    {{ $t('signin.deny') }}
                  </button>
                  <button
                    type="button"
                    class="oa__btn oa__btn--primary"
                    :aria-disabled="busy"
                    @click="answer(true)"
                  >
                    {{ $t('signin.allow') }}
                  </button>
                </div>
              </div>
            </div>
          </template>

          <!-- No room for one more -->
          <template v-else-if="view === 'limit'">
            <h1 class="oa__title">
              {{
                full
                  ? $t('signin.limit_title', { limit })
                  : $t('signin.limit_freed_title')
              }}
            </h1>
            <p class="oa__lead" role="status">
              {{
                full
                  ? $t('signin.limit_body', { client: clientName })
                  : $t('signin.limit_freed_body', { count: mine.length, limit })
              }}
            </p>
            <TransitionGroup tag="ul" name="oa-row" class="oa__rows">
              <li v-for="item in removable" :key="item.id" class="oa__row">
                <span class="oa__person">
                  <strong>{{ item.label }}</strong>
                  <span class="oa__hint">
                    {{
                      item.kind === 'browser'
                        ? $t('signin.kind_browser')
                        : $t('signin.kind_key')
                    }},
                    {{
                      isMcpConnectionExpired(item)
                        ? $t('signin.row_expired', { date: format.dayMonth(item.expiresAt) })
                        : item.lastUsedAt
                          ? $t('signin.row_used', { date: format.dayMonth(item.lastUsedAt) })
                          : $t('signin.row_never')
                    }}
                  </span>
                </span>
                <button
                  type="button"
                  class="oa__btn oa__btn--danger"
                  :aria-label="
                    $t('signin.row_remove_label', { label: item.label })
                  "
                  @click="remove(item)"
                >
                  {{
                    isMcpConnectionExpired(item)
                      ? $t('connect.remove')
                      : $t('connect.revoke')
                  }}
                </button>
              </li>
            </TransitionGroup>
            <p v-if="failure" class="oa__error" role="alert">
              {{ $t('signin.failed_answer') }}
            </p>
            <p class="oa__after">
              <NuxtLinkLocale to="/profile/connect">{{
                $t('signin.show_all')
              }}</NuxtLinkLocale>
            </p>
            <div class="oa__act">
              <button
                type="button"
                class="oa__btn oa__btn--ghost"
                :aria-disabled="busy"
                @click="answer(false)"
              >
                {{ $t('signin.deny') }}
              </button>
              <button
                type="button"
                class="oa__btn oa__btn--primary"
                :aria-disabled="full"
                @click="!full && (view = 'consent')"
              >
                {{ $t('signin.continue') }}
              </button>
            </div>
          </template>

          <!-- The answer was given -->
          <div v-else role="status">
            <template v-if="view === 'done'">
              <h1 class="oa__title">{{ $t('signin.done_title', { client: clientName }) }}</h1>
              <p class="oa__lead">
                {{
                  $t('signin.done_body', {
                    client: clientName,
                    date: format.longDate(until ?? endsAt),
                  })
                }}
              </p>
              <div class="oa__act">
                <NuxtLinkLocale to="/profile/connect" class="oa__btn oa__btn--ghost">
                  {{ $t('signin.my_connections') }}
                </NuxtLinkLocale>
                <button type="button" class="oa__btn oa__btn--primary" @click="leave">
                  {{ $t('signin.back_to', { client: clientName }) }}
                </button>
              </div>
            </template>

            <template v-else-if="view === 'denied'">
              <h1 class="oa__title">{{ $t('signin.denied_title') }}</h1>
              <p class="oa__lead">{{ $t('signin.denied_body', { client: clientName }) }}</p>
              <div class="oa__act">
                <button type="button" class="oa__btn oa__btn--primary" @click="leave">
                  {{ $t('signin.back_to', { client: clientName }) }}
                </button>
              </div>
            </template>

            <template v-else-if="view === 'bad'">
              <h1 class="oa__title">{{ $t('signin.stopped_title') }}</h1>
              <p class="oa__lead">{{ $t('signin.bad_body') }}</p>
              <dl class="oa__compare">
                <div>
                  <dt>{{ $t('signin.bad_requested') }}</dt>
                  <dd class="oa__mono oa__mono--alarm">{{ inspection?.requested }}</dd>
                </div>
                <div v-if="inspection?.described">
                  <dt>{{ $t('signin.bad_described') }}</dt>
                  <dd class="oa__mono oa__mono--plain">{{ inspection.described }}</dd>
                </div>
              </dl>
              <p class="oa__lead oa__lead--small">{{ $t('signin.bad_advice') }}</p>
              <div class="oa__act">
                <NuxtLinkLocale to="/profile/connect" class="oa__btn oa__btn--ghost">
                  {{ $t('signin.my_connections') }}
                </NuxtLinkLocale>
              </div>
            </template>

            <template v-else>
              <h1 class="oa__title">
                {{
                  view === 'client'
                    ? $t('signin.stopped_title')
                    : view === 'off'
                      ? $t('signin.off_title')
                      : view === 'failed'
                        ? $t('signin.failed_title')
                        : $t('signin.expired_title')
                }}
              </h1>
              <p class="oa__lead">
                {{
                  view === 'client'
                    ? $t('signin.client_body')
                    : view === 'off'
                      ? $t('signin.off_body')
                      : view === 'failed'
                        ? $t('signin.failed_body')
                        : $t('signin.expired_body')
                }}
              </p>
              <div class="oa__act">
                <button
                  v-if="view === 'failed'"
                  type="button"
                  class="oa__btn oa__btn--primary"
                  @click="start"
                >
                  {{ $t('connect.retry') }}
                </button>
                <NuxtLinkLocale v-else :to="localePath('/profile/connect')" class="oa__btn oa__btn--ghost">
                  {{ $t('signin.my_connections') }}
                </NuxtLinkLocale>
              </div>
            </template>
          </div>
        </div>
      </main>

      <p v-if="view === 'consent'" class="oa__foot">{{ $t('signin.not_you') }}</p>
    </div>
  </div>
</template>

<style scoped>
.oa {
  position: relative;
  min-height: 100vh;
  box-sizing: border-box;
  padding: 32px 16px 48px;
  overflow: hidden;
  background: #0f0b13;
  color: #f3eef5;
  font:
    16px/1.5 Geist,
    system-ui,
    sans-serif;
}
.oa :deep(a),
.oa a {
  color: #f5a16b;
  text-underline-offset: 3px;
}
.oa a:hover {
  color: #ffc39a;
}
/* `:where` keeps these resets weaker than every class below. */
.oa :where(button, input) {
  font: inherit;
  color: inherit;
}
.oa :where(button) {
  border: 0;
  background: none;
  cursor: pointer;
}
.oa button:focus-visible,
.oa a:focus-visible,
.oa input:focus-visible {
  outline: 2px solid #f5a16b;
  outline-offset: 3px;
}
.oa strong {
  font-weight: 600;
}

/* Two slow dashed orbits behind the card, as on the landing. */
.oa__orbits {
  position: absolute;
  left: 50%;
  top: 104px;
  width: 0;
  height: 0;
}
.oa__orbit {
  position: absolute;
  border-radius: 50%;
  animation: oa-ring ease-in-out infinite alternate;
}
.oa__orbit--near {
  left: -380px;
  top: -190px;
  width: 760px;
  height: 400px;
  border: 1px dashed rgba(201, 161, 228, 0.2);
  animation-duration: 16s;
}
.oa__orbit--far {
  left: -580px;
  top: -300px;
  width: 1160px;
  height: 620px;
  border: 1px dashed rgba(201, 161, 228, 0.14);
  animation-duration: 21s;
}

.oa__wrap {
  position: relative;
  max-width: 528px;
  margin: 0 auto;
  transition: max-width 0.35s cubic-bezier(0.2, 0.7, 0.2, 1);
}
.oa__wrap--wide {
  max-width: 968px;
}
.oa__brand {
  display: flex;
  justify-content: center;
  margin-bottom: 28px;
  color: #f3eef5 !important;
}
.oa__card {
  padding: 30px 34px 28px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 26px;
  background: #17111c;
  box-shadow: 0 36px 100px rgba(0, 0, 0, 0.45);
}
.oa__view {
  animation: oa-in 0.35s ease-out;
}
.oa__center {
  text-align: center;
}
.oa__title {
  margin: 0;
  font-size: 25px;
  font-weight: 600;
  line-height: 1.28;
  letter-spacing: -0.01em;
  text-align: center;
  text-wrap: balance;
}
.oa__title--spaced {
  margin-bottom: 22px;
}
.oa__lead {
  margin: 12px 0 0;
  color: #cfc5d3;
  text-align: center;
  text-wrap: pretty;
}
.oa__lead--small {
  font-size: 15px;
}
.oa__foot {
  margin: 18px 0 0;
  color: #b9aebe;
  font-size: 15px;
  text-align: center;
}
.oa__after {
  margin: 11px 0 0;
  color: #cfc5d3;
  font-size: 15px;
}
.oa__error {
  margin: 12px 0 0;
  color: #f7a59c;
  font-size: 15px;
}

/* The question */
.oa__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 980px) {
  .oa__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 44px;
  }
}
.oa__col {
  display: flex;
  flex-direction: column;
}
.oa__sec {
  padding: 18px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.oa__sec--last {
  padding-bottom: 0;
}
.oa__sec h2 {
  margin: 0 0 10px;
  color: #ab9faf;
  font-size: 14px;
  font-weight: 500;
}
.oa__sec p {
  margin: 0;
}
.oa__sec .oa__after {
  margin-top: 11px;
}
.oa__facts {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 10px 14px;
  margin: 0;
}
.oa__facts dt {
  color: #ab9faf;
}
.oa__facts dd {
  margin: 0;
}
.oa__hint {
  display: block;
  color: #ab9faf;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.oa__mono {
  display: block;
  color: #ab9faf;
  font:
    13px/1.5 'Geist Mono',
    monospace;
  overflow-wrap: anywhere;
}
.oa__mono--alarm {
  margin: 3px 0 0;
  color: #f7a59c;
  font-size: 14px;
}
.oa__mono--plain {
  margin: 3px 0 0;
  color: inherit;
  font-size: 14px;
}
.oa__note {
  display: flex;
  gap: 11px;
  margin-top: 14px;
  padding: 13px 15px;
  border-radius: 14px;
  font-size: 15px;
  line-height: 1.5;
}
.oa__note svg {
  flex: none;
  margin-top: 2px;
}
.oa__note--ok {
  background: #1d2420;
}
.oa__note--ok svg {
  color: #7fd6a8;
}
.oa__note--warn {
  background: #33231a;
}
.oa__note--warn svg {
  color: #f5a16b;
}
.oa__account {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 13px;
}
.oa__avatar {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: #f5a16b;
  color: #1a1016;
  font-size: 14px;
  font-weight: 600;
}
.oa__person {
  flex: 1 1 190px;
  min-width: 0;
}
.oa__person strong {
  display: block;
}
.oa__terms {
  display: flex;
  padding: 4px;
  border-radius: 14px;
  background: #0f0b13;
}
.oa__term {
  flex: 1;
  height: 44px;
  border-radius: 11px;
  color: #b9aebe;
  font-size: 15px;
  font-weight: 500;
  text-align: center;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    box-shadow 0.2s ease;
}
.oa__term[aria-pressed='true'] {
  background: #332840;
  color: #f3eef5;
  box-shadow: inset 0 0 0 1px rgba(245, 161, 107, 0.6);
}

/* Buttons */
.oa__act {
  display: flex;
  gap: 10px;
  margin-top: 24px;
}
.oa__act--bottom {
  margin-top: auto;
  padding-top: 24px;
}
.oa__btn {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  height: 50px;
  padding: 0 22px;
  border-radius: 99px;
  font-weight: 600;
  text-decoration: none;
  transition:
    background 0.2s ease,
    transform 0.12s ease;
}
.oa__btn:active:not([aria-disabled='true']) {
  transform: scale(0.98);
}
.oa__btn--primary {
  background: #f5a16b;
  color: #1a1016 !important;
}
.oa__btn--primary:not([aria-disabled='true']):hover {
  background: #ffb887;
}
.oa__btn--primary[aria-disabled='true'] {
  background: #2a2131;
  color: #ab9faf !important;
  cursor: default;
}
.oa__btn--ghost {
  border: 1px solid rgba(255, 255, 255, 0.22) !important;
  color: #f3eef5 !important;
  font-weight: 500;
}
.oa__btn--ghost:hover,
.oa__btn--text:hover,
.oa__btn--danger:hover {
  background: rgba(255, 255, 255, 0.06);
}
.oa__btn--text {
  flex: none;
  height: 44px;
  margin-right: -6px;
  padding: 0 14px;
  color: #f5a16b;
  font-size: 15px;
  font-weight: 500;
}
.oa__btn--danger {
  flex: none;
  height: 44px;
  padding: 0 16px;
  border: 1px solid rgba(255, 255, 255, 0.18) !important;
  color: #f7a59c;
  font-size: 15px;
  font-weight: 500;
}

/* Sign in */
.oa__fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 24px;
}
.oa__fields .oa__btn {
  flex: none;
  margin-top: 6px;
}
.oa__fields .oa__error {
  margin: 0;
}
.oa__label {
  display: block;
  margin-bottom: 7px;
  font-size: 15px;
  font-weight: 500;
}
.oa__input {
  display: block;
  width: 100%;
  height: 50px;
  box-sizing: border-box;
  padding: 0 16px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 14px;
  background: #0f0b13;
  transition: border-color 0.2s ease;
}
.oa__input:hover {
  border-color: rgba(255, 255, 255, 0.3);
}

/* The limit */
.oa__rows {
  position: relative;
  margin: 20px 0 0;
  padding: 0;
  list-style: none;
}
.oa__row {
  display: flex;
  align-items: center;
  gap: 13px;
  min-height: 68px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.oa-row-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}
.oa-row-leave-to {
  opacity: 0;
  transform: translateX(16px);
}
.oa-row-move {
  transition: transform 0.25s ease;
}

/* A return address that does not match */
.oa__compare {
  display: grid;
  gap: 12px;
  margin: 22px 0 0;
  padding: 16px 18px;
  border-radius: 16px;
  background: #0f0b13;
}
.oa__compare dt {
  color: #ab9faf;
  font-size: 14px;
}

@keyframes oa-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}
@keyframes oa-ring {
  from {
    scale: 0.99;
  }
  to {
    scale: 1.01;
  }
}
@media (max-width: 560px) {
  .oa__card {
    padding: 24px 20px 22px;
    border-radius: 22px;
  }
  .oa__switch {
    margin-left: 55px;
  }
  .oa__act {
    flex-direction: column-reverse;
  }
  .oa__act > * {
    flex: none;
    width: 100%;
    box-sizing: border-box;
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa *,
  .oa__wrap {
    animation: none !important;
    transition: none !important;
  }
}
</style>
