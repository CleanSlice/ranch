/**
 * What the /install page says about a local Ranch, in one place.
 *
 * The ports are the ones the code uses, not the ones older docs list:
 * `nuxt dev --port 3000` in app/package.json, `--port 3001` in
 * admin/package.json, `PORT=3333` in api/.env.example (main.ts defaults to
 * 3000 only when no .env is present). Change them here and the terminal,
 * the address list and the step texts follow.
 */
export interface ILocalPorts {
  console: number;
  admin: number;
  api: number;
}

export const LOCAL_PORTS: Readonly<ILocalPorts> = {
  console: 3000,
  admin: 3001,
  api: 3333,
};

export const REPO_URL = 'https://github.com/CleanSlice/ranch';
export const DEPLOY_GUIDE_URL = `${REPO_URL}/blob/main/docs/guides/deploy.md`;
export const CLI_PACKAGE = '@cleanslice/ranch';

export type PackageManager = 'bun' | 'npm';

/** The global install line for a package manager. `-g` is what puts `ranch` on PATH. */
export function installCommand(pm: PackageManager): string {
  return pm === 'bun' ? `bun add -g ${CLI_PACKAGE}` : `npm install -g ${CLI_PACKAGE}`;
}

/**
 * Install and start in one line, for the landing's first screen. npm, because
 * a visitor who has not met Ranch has Node more often than Bun; the install
 * page offers both.
 */
export function quickStartCommand(): string {
  return `${installCommand('npm')} && ranch dev`;
}

export interface ILocalAddress {
  key: 'admin' | 'console' | 'api';
  url: string;
}

/** The three addresses `ranch dev` ends with, in the order a newcomer needs them. */
export function localAddresses(ports: ILocalPorts = LOCAL_PORTS): ILocalAddress[] {
  return [
    { key: 'admin', url: `http://localhost:${ports.admin}` },
    { key: 'console', url: `http://localhost:${ports.console}` },
    { key: 'api', url: `http://localhost:${ports.api}/api` },
  ];
}

/** One line of the terminal on the page. `mark` ties an address line to its label. */
export interface ITerminalLine {
  text: string;
  tone?: 'prompt' | 'start' | 'ok' | 'muted';
  mark?: ILocalAddress['key'];
}

/**
 * The end of a `ranch dev` run. The CLI lines are its own strings
 * (@cleanslice/ranch 0.1.13, src/commands/dev.ts); the last four are what the
 * API (`main.ts`) and the two Nuxt dev servers print once they listen.
 * Turbo's other output between them is folded into "…".
 */
export function devTerminal(ports: ILocalPorts = LOCAL_PORTS): ITerminalLine[] {
  return [
    { text: '$ ranch dev', tone: 'prompt' },
    { text: '◐ Testing api + app + admin...', tone: 'start' },
    { text: '✔ Tests passed', tone: 'ok' },
    { text: '✔ k3d cluster ranch: ready (kubeconfig: ~/.kube/ranch-local.yaml)', tone: 'ok' },
    { text: '◐ Starting LightRAG stack (Ollama + Postgres + LightRAG)...', tone: 'start' },
    { text: '◐ Starting api + app + admin (dev)...', tone: 'start' },
    { text: '…', tone: 'muted' },
    { text: `api:dev: Ranch API running on: http://localhost:${ports.api}` },
    { text: `api:dev: Swagger UI: http://localhost:${ports.api}/api`, mark: 'api' },
    { text: `app:dev:   ➜ Local:    http://localhost:${ports.console}/`, mark: 'console' },
    { text: `admin:dev:   ➜ Local:    http://localhost:${ports.admin}/`, mark: 'admin' },
  ];
}
