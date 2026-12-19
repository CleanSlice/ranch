import { ISecretGateway } from '../secret.gateway';
import type { ISecretListData, SecretProviderTypes } from '../secret.types';

/**
 * For specs only: one agent's secret store in memory, behaving like the
 * provider it is told to be, so a rule about names is tested on the names
 * each provider really lists and accepts.
 *
 *  - `aws`: one flat map; a name is the key, whole.
 *  - `file`: one map per scope file. A listing names every entry
 *    `<scope>/<key>`; a write splits the name at its first slash, and a bare
 *    name lands in the scope named after the agent; a replace rewrites that
 *    one scope and leaves the others alone.
 *
 * The store is given, and read back, by the names a listing shows.
 */
export class MemorySecretGateway extends ISecretGateway {
  private readonly scopes = new Map<string, Record<string, string>>();

  constructor(
    private readonly provider: SecretProviderTypes,
    private readonly agentId: string,
    listed: Record<string, string> = {},
  ) {
    super();
    for (const [name, value] of Object.entries(listed)) {
      const { scope, key } = this.split(name, true);
      this.scope(scope)[key] = value;
    }
  }

  /** The whole store as a listing names it: what a spec compares. */
  snapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [scope, entries] of this.scopes) {
      for (const [key, value] of Object.entries(entries)) {
        out[this.provider === 'file' ? `${scope}/${key}` : key] = value;
      }
    }
    return out;
  }

  list(_agentId: string): Promise<ISecretListData> {
    const secrets = Object.entries(this.snapshot())
      .map(([name, value]) => ({ name, value, updatedAt: null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return Promise.resolve({ provider: this.provider, secrets });
  }

  set(_agentId: string, name: string, value: string): Promise<void> {
    const { scope, key } = this.split(name, false);
    this.scope(scope)[key] = value;
    return Promise.resolve();
  }

  delete(_agentId: string, name: string): Promise<void> {
    const { scope, key } = this.split(name, false);
    delete this.scope(scope)[key];
    return Promise.resolve();
  }

  replaceAll(_agentId: string, store: Record<string, string>): Promise<void> {
    this.scopes.set(this.provider === 'file' ? this.agentId : '', { ...store });
    return Promise.resolve();
  }

  private scope(name: string): Record<string, string> {
    let entries = this.scopes.get(name);
    if (!entries) {
      entries = {};
      this.scopes.set(name, entries);
    }
    return entries;
  }

  private split(name: string, listed: boolean): { scope: string; key: string } {
    if (this.provider !== 'file') return { scope: '', key: name };
    const slash = name.indexOf('/');
    if (slash === -1) {
      if (listed)
        throw new Error(`a file listing names <scope>/<key>: ${name}`);
      return { scope: this.agentId, key: name };
    }
    return {
      scope: name.slice(0, slash) || this.agentId,
      key: name.slice(slash + 1),
    };
  }
}
