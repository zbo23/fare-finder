// Tiny GitHub client for the app: reads and saves docs/trips.json in your repository
// and can start the daily fare check early. The token stays in this phone's storage
// and is only ever sent to api.github.com.
(function () {
  const API = 'https://api.github.com';
  const KEY = 'ff-github';
  const TRIPS_PATH = 'docs/trips.json';
  const WORKFLOW = 'check-fares.yml';

  function settings() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
  }
  function saveSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
  function forget() { localStorage.removeItem(KEY); }

  // On GitHub Pages the address tells us the repository: owner.github.io/repo/
  function guessRepo(loc = window.location) {
    const m = loc.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
    if (!m) return '';
    const first = loc.pathname.split('/').filter(Boolean)[0];
    return `${m[1]}/${first || `${m[1]}.github.io`}`;
  }

  function validRepo(r) { return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(r || ''); }

  function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function fromBase64(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  async function call(method, path, body, s = settings()) {
    if (!s || !validRepo(s.repo) || !s.token) throw new Error('GitHub is not connected');
    const res = await fetch(`${API}/repos/${s.repo}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${s.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(explain(res.status, data.message));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function explain(status, message) {
    if (status === 401) return 'GitHub did not accept the token. It may have expired; make a new one.';
    if (status === 403) return 'The token is missing a permission (Contents and Actions, read and write).';
    if (status === 404) return 'GitHub could not find that repository, or the token cannot see it.';
    return `GitHub answered ${status}${message ? ': ' + message : ''}`;
  }

  async function test(s) {
    const repo = await call('GET', '', null, s);
    return { branch: repo.default_branch || 'main', canWrite: Boolean(repo.permissions?.push) };
  }

  async function loadTrips() {
    const file = await call('GET', `/contents/${TRIPS_PATH}`);
    return { data: JSON.parse(fromBase64(file.content)), sha: file.sha };
  }

  async function saveTrips(data, sha) {
    const content = toBase64(JSON.stringify(data, null, 2) + '\n');
    const put = (s) => call('PUT', `/contents/${TRIPS_PATH}`, { message: 'Update trips from the app', content, sha: s });
    try {
      return (await put(sha)).content.sha;
    } catch (e) {
      // Someone (usually the daily check) changed the repo since we loaded; use the newest version's id and try once more.
      if (e.status === 409 || e.status === 422) {
        const latest = await call('GET', `/contents/${TRIPS_PATH}`);
        return (await put(latest.sha)).content.sha;
      }
      throw e;
    }
  }

  async function runCheck() {
    const { branch } = await test();
    await call('POST', `/actions/workflows/${WORKFLOW}/dispatches`, { ref: branch });
  }

  window.FareGitHub = { settings, saveSettings, forget, guessRepo, validRepo, test, loadTrips, saveTrips, runCheck, toBase64, fromBase64 };
})();
