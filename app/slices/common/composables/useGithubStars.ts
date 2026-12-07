import {
  cachedStarsValue,
  readCachedStars,
  REPO_API_URL,
  starCountFrom,
  STARS_CACHE_KEY,
} from '#common/utils/githubStars';

/**
 * The repository's star count for the landing's GitHub buttons (RANCH-14).
 *
 * One value for the page: the header and the hero both show it, and
 * `useState` makes them read the same ref and ask GitHub once. The count is
 * null until it is known and stays null when GitHub does not answer (rate
 * limit, a blocked request, no network): the button is then shown without a
 * number and works all the same.
 *
 * Asked from the browser only. The answer is per visitor's address, so asking
 * from the server would spend the site's own allowance on every page view.
 */
export function useGithubStars() {
  const stars = useState<number | null>('github-stars', () => null);
  const asked = useState<boolean>('github-stars-asked', () => false);

  async function load() {
    if (asked.value) return;
    asked.value = true;

    let storage: Storage | null = null;
    try {
      storage = window.sessionStorage;
      const cached = readCachedStars(storage.getItem(STARS_CACHE_KEY), Date.now());
      if (cached !== null) {
        stars.value = cached;
        return;
      }
    } catch {
      // Private window or blocked storage: ask GitHub and keep nothing.
      storage = null;
    }

    try {
      const response = await fetch(REPO_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) return;
      const count = starCountFrom(await response.json());
      if (count === null) return;
      stars.value = count;
      try {
        storage?.setItem(STARS_CACHE_KEY, cachedStarsValue(count, Date.now()));
      } catch {
        // A full or blocked storage costs one more request next time, nothing else.
      }
    } catch {
      // No answer: the button stays without a number.
    }
  }

  onMounted(load);

  return { stars };
}
