// RANCH-8, story 3 (audit §2, workspace read bypasses write-only): stored
// secrets stay write-only through the workspace file surfaces.
//
//   node specs/032-agent-user-access/e2e/audit-files.mjs
//
// The secret stores of an agent's workspace are `data/secrets/`,
// `data/channels/`, `data/channels.json` and `browser-state/`. For the
// limited Admin on access-bravo, and for the Owner on bravo and on the Ranch
// assistant, through the routes and through the assistant's file tools:
//
//   1. reading one, under every spelling of its path, is refused with the
//      write-only sentence;
//   2. writing, deleting and minting an open link for one are refused;
//   3. an ordinary file is not refused by the rule (it gets as far as the
//      storage);
//   4. the same through read_agent_file, write_agent_file and
//      delete_agent_file.
//
// Not covered here: this stack has no S3 bucket, so no marker can be
// planted, and list, export and import (which leave the stores out rather
// than refuse them) are covered by the API specs instead
// (workspaceFiles.spec.ts, file.controller.spec.ts, tool-secrets.spec.ts,
// workspaceArchive.service.spec.ts).
//
// Needs: API :3333 after seed.mjs.
import { ADMIN_USER, AGENTS, OWNER, api, check, done, section } from './lib.mjs';
import { answer, assistantFor } from './audit.lib.mjs';

const REFUSAL = "This file holds stored secrets and is write-only. Change them in the agent's Secrets or Connections settings.";
const BRAVO = AGENTS.b.id;
const RANCH = AGENTS.ranch.id;

const SPELLINGS = [
  'data/channels/telegram.json',
  'data/channels.json',
  'data/secrets/agent.json',
  'browser-state/admin/default.json',
  './data//Secrets/agent.json',
  'Data/Channels/Telegram.json',
  'data%2Fsecrets%2Fagent.json',
  'data\\secrets\\agent.json',
  'data/secrets/',
  'BROWSER-STATE/x.json',
];

const said = (res) => String(res.raw?.message ?? res.body?.message ?? '');

for (const [who, agentId, label] of [
  [ADMIN_USER, BRAVO, 'the limited Admin on bravo'],
  [OWNER, BRAVO, 'the Owner on bravo'],
  [OWNER, RANCH, 'the Owner on the Ranch assistant'],
]) {
  section(`1–3. ${label}`);
  for (const path of SPELLINGS) {
    const res = await api(`/agents/${agentId}/files/content?path=${encodeURIComponent(path)}`, { as: who });
    check(res.status === 403 && said(res) === REFUSAL, `audit: reading «${path}» is refused as write-only (${res.status})`);
  }
  const put = await api(`/agents/${agentId}/files/content?path=${encodeURIComponent('data/secrets/agent.json')}`, {
    method: 'PUT',
    as: who,
    body: { content: '{"x":"y"}' },
  });
  check(put.status === 403 && said(put) === REFUSAL, `writing a secret store is refused (${put.status})`);
  const del = await api(`/agents/${agentId}/files/content?path=${encodeURIComponent('data/channels/telegram.json')}`, { method: 'DELETE', as: who });
  check(del.status === 403 && said(del) === REFUSAL, `deleting one is refused (${del.status})`);
  const delDir = await api(`/agents/${agentId}/files/content?path=${encodeURIComponent('browser-state')}&recursive=true`, { method: 'DELETE', as: who });
  check(delDir.status === 403, `deleting the browser-state folder is refused (${delDir.status})`);
  const link = await api(`/agents/${agentId}/files/open-link`, { method: 'POST', as: who, body: { path: 'data/channels.json' } });
  check(link.status === 403 && said(link) === REFUSAL, `no open link is minted for one (${link.status})`);
  const plain = await api(`/agents/${agentId}/files/content?path=notes.md`, { as: who });
  check(plain.status !== 403, `an ordinary file is not refused by the rule (${plain.status})`);
  const plainLink = await api(`/agents/${agentId}/files/open-link`, { method: 'POST', as: who, body: { path: 'notes.md' } });
  check(plainLink.status === 200, `an open link is still minted for an ordinary file (${plainLink.status})`);
}

section('4. The assistant’s file tools, for the Owner');
{
  const mcp = await assistantFor(OWNER);
  for (const agentId of [BRAVO, RANCH]) {
    const read = await mcp.call('read_agent_file', { agentId, path: 'data/channels/telegram.json' });
    check(read.refused && read.text.includes(REFUSAL), `audit: read_agent_file refuses on ${agentId === RANCH ? 'the assistant' : 'bravo'}`);
    const write = await mcp.call('write_agent_file', { agentId, path: 'data/secrets/agent.json', content: '{}' });
    check(write.refused && write.text.includes(REFUSAL), `write_agent_file refuses before any proposal`);
    const del = await mcp.call('delete_agent_file', { agentId, path: './data/Secrets/agent.json', confirm: true });
    check(del.refused && del.text.includes(REFUSAL), `delete_agent_file refuses`);
    const plain = await mcp.call('read_agent_file', { agentId, path: 'notes.md' });
    check(!plain.text.includes(REFUSAL), 'an ordinary file is not refused by the rule');
    const list = await mcp.call('list_agent_files', { agentId });
    const body = answer(list);
    check(!/data\/secrets|data\/channels|browser-state/.test(JSON.stringify(body?.files ?? [])), 'list_agent_files lists no secret store');
  }
  await mcp.close();
}

done('audit-files');
