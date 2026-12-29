/**
 * Every route a person may call, and the tool that does the same
 * (RANCH-122, `docs/adr/one-tool-server.md`).
 *
 * "Everything the console can do has a tool" was a rule the reviewer held.
 * This table is the rule as a file: one row per route, and
 * `toolCoverage.spec.ts` fails on a route that has none. A row says one of
 * three things:
 *
 * - `tools`: the registered tools that do what the route does. More than one
 *   when a route's work is split between tools.
 * - `consoleOnly`: there is no tool on purpose, and why. A file picked from
 *   the person's machine, a key that is shown once, a sign-in.
 * - `gap`: there should be a tool and there is none yet, with the task that
 *   will add it (`RANCH-<n>`).
 *
 * A new route is filed here in the pull request that adds it. Prefer
 * `tools`; write `consoleOnly` only when a tool would be wrong, not when it
 * is merely missing.
 */
export type IToolCoverageEntry =
  | { tools: readonly string[] }
  | { consoleOnly: string }
  | { gap: string };

/** `METHOD /path` as the route table prints it → what covers it. */
export const TOOL_COVERAGE: Readonly<Record<string, IToolCoverageEntry>> = {
  // Agents
  'GET /agents': { tools: ['list_agents'] },
  'POST /agents': { tools: ['create_agent'] },
  'GET /agents/status': { tools: ['list_agents', 'get_agent_status'] },
  'GET /agents/capacity': { tools: ['get_cluster_capacity'] },
  'GET /agents/admin/current': { tools: ['get_rancher_status'] },
  'POST /agents/restart-by-template/:templateId': {
    tools: ['restart_template_agents'],
  },
  'GET /agents/:id': { tools: ['get_agent'] },
  'PUT /agents/:id': {
    tools: [
      'update_agent',
      'set_agent_limits',
      'set_agent_visibility',
      'set_landing_agent',
    ],
  },
  'DELETE /agents/:id': { tools: ['delete_agent'] },
  'GET /agents/:id/built-from': { tools: ['get_agent_built_from'] },
  'GET /agents/:id/env': { tools: ['get_agent_env'] },
  'GET /agents/:id/example-questions': { tools: ['get_template'] },
  'GET /agents/:id/mcps': { tools: ['list_agent_mcps'] },
  'GET /agents/:id/mcp-status': { tools: ['list_agent_mcps'] },
  'GET /agents/:id/metrics': { tools: ['get_agent_status'] },
  'GET /agents/:id/tool-state': { tools: ['get_agent_status'] },
  'GET /agents/:id/tools': {
    gap: 'RANCH-132: a tool that lists the tools an agent is given, as the Tools panel of its chat shows them',
  },
  'PUT /agents/:id/pin': { tools: ['pin_agent'] },
  'DELETE /agents/:id/pin': { tools: ['pin_agent'] },
  'POST /agents/:id/promote-admin': { tools: ['set_agent_admin'] },
  'DELETE /agents/:id/promote-admin': { tools: ['set_agent_admin'] },
  'POST /agents/:id/restart': { tools: ['restart_agent'] },
  'POST /agents/:id/start': { tools: ['start_agent'] },
  'POST /agents/:id/stop': { tools: ['stop_agent'] },
  'GET /agents/:id/channels': { tools: ['get_agent_channels'] },
  'PUT /agents/:id/channels': { tools: ['set_agent_channels'] },
  'GET /agents/:id/channels/state': { tools: ['check_agent_channels'] },

  // Agents: a person's own
  'GET /me/agent-offer': {
    gap: 'RANCH-132: a person tool that says whether they can create an agent of their own, from which templates and with how much quota left',
  },
  'POST /me/agents': {
    gap: 'RANCH-132: a person tool that creates an agent of their own within their quota (create_agent is for operators)',
  },
  'GET /me/activity': {
    gap: 'RANCH-132: what each agent is doing in the person’s conversation (working, unseen reply, unfinished turn), in list_agents or a tool of its own',
  },

  // Agents: request limits
  'GET /agent-limits': { tools: ['list_agent_limits'] },
  'GET /agents/:agentId/limits': { tools: ['get_agent_limits'] },
  'PUT /agents/:agentId/limits': { tools: ['set_agent_limits'] },
  'GET /agents/:agentId/limits/enabled': { tools: ['get_agent_limits'] },
  'GET /agents/:agentId/load': { tools: ['get_agent_limits'] },

  // Agents: events and notifications
  'GET /agent-events': { tools: ['list_agent_events'] },
  'GET /agent-incidents': { tools: ['list_agent_incidents'] },
  'GET /agent-events/destination': { tools: ['get_notification_destination'] },
  'PUT /agent-events/destination': { tools: ['set_notification_destination'] },
  'DELETE /agent-events/destination': {
    tools: ['remove_notification_destination'],
  },
  'POST /agent-events/destination/test': { tools: ['send_test_notification'] },

  // Agents: logs and usage
  'GET /agents/:agentId/logs': { tools: ['get_agent_logs'] },
  'GET /agents/:agentId/logs/summary': { tools: ['get_agent_logs'] },
  'GET /agents/:agentId/usage': { tools: ['agent_usage'] },
  'GET /usage/overview': { tools: ['get_usage_overview'] },

  // Agent workspace: files
  'GET /agents/:agentId/files': { tools: ['list_agent_files'] },
  'DELETE /agents/:agentId/files': { tools: ['delete_agent_file'] },
  'GET /agents/:agentId/files/content': { tools: ['read_agent_file'] },
  'PUT /agents/:agentId/files/content': {
    tools: ['write_agent_file', 'create_agent_file'],
  },
  'DELETE /agents/:agentId/files/content': { tools: ['delete_agent_file'] },
  'GET /agents/:agentId/files/export': { tools: ['export_agent_files'] },
  'POST /agents/:agentId/files/export': {
    consoleOnly:
      'Streams a zip of the files ticked in the Files tab to the browser; a zip cannot travel through a chat, and export_agent_files points to the whole-workspace download.',
  },
  'GET /agents/:agentId/files/limits': {
    consoleOnly:
      'The size and format limits the Files tab reads to lay itself out; the file tools hold the same limits and say so when one is reached.',
  },
  'POST /agents/:agentId/files/open-link': {
    consoleOnly:
      'Mints a short-lived link that opens the stored file in a new browser tab without a login; read_agent_file returns the text to an assistant.',
  },
  'POST /agents/:agentId/files/sync': { tools: ['sync_agent_files'] },

  // Agent workspace: import
  'POST /agents/:agentId/files/import/stage': {
    consoleOnly:
      'Uploads an archive picked from the person’s machine; import_agent_files takes a chat attachment or a link instead.',
  },
  'POST /agents/:agentId/files/import/stage-files': {
    consoleOnly:
      'Uploads files picked from the person’s machine; import_agent_files takes chat attachments instead.',
  },
  'POST /agents/:agentId/files/import/resolve': {
    tools: ['import_agent_files'],
  },
  'GET /agents/:agentId/files/import/:importId/plan': {
    tools: ['import_agent_files'],
  },
  'POST /agents/:agentId/files/import/:importId/apply': {
    tools: ['import_agent_files'],
  },

  // Agent workspace: change proposals
  'GET /agents/:agentId/files/proposals': {
    tools: ['write_agent_file', 'create_agent_file', 'import_agent_files'],
  },
  'GET /agents/:agentId/files/proposals/:proposalId': {
    tools: ['write_agent_file', 'create_agent_file', 'import_agent_files'],
  },
  'GET /agents/:agentId/files/proposals/:proposalId/content': {
    consoleOnly:
      'The proposed text as raw bytes for the console’s editor, so the person can edit it before applying; the agent that proposed it wrote that text.',
  },
  'GET /agents/:agentId/files/proposals/:proposalId/diff': {
    consoleOnly:
      'The full diff as raw text for the card the person accepts on; the tool that proposed the change answers with its counts and holds both texts.',
  },
  'POST /agents/:agentId/files/proposals/:proposalId/apply': {
    tools: ['write_agent_file', 'create_agent_file', 'import_agent_files'],
  },
  'POST /agents/:agentId/files/proposals/:proposalId/skip': {
    gap: 'RANCH-135: a way for the file tools to skip a pending proposal when the person says no in the chat',
  },

  // Agent workspace: identity files
  'GET /agents/:agentId/identity': { tools: ['read_agent_file'] },
  'PUT /agents/:agentId/identity/:name': { tools: ['write_agent_file'] },

  // Agent workspace: secrets
  'GET /agents/:agentId/secrets': { tools: ['list_agent_secrets'] },
  'PUT /agents/:agentId/secrets': { tools: ['set_agent_secret'] },
  'DELETE /agents/:agentId/secrets': { tools: ['delete_agent_secret'] },
  'POST /agents/:agentId/secrets/replace': { tools: ['replace_agent_secrets'] },

  // Agent workspace: share link
  'GET /agents/:agentId/share-link': { tools: ['get_share_link'] },
  'POST /agents/:agentId/share-link': { tools: ['create_share_link'] },
  'POST /agents/:agentId/share-link/regenerate': {
    tools: ['regenerate_share_link'],
  },
  'DELETE /agents/:agentId/share-link': { tools: ['revoke_share_link'] },

  // Peers (A2A)
  'GET /agent-links': { tools: ['list_agent_peers'] },
  'GET /agents/:agentId/card': { tools: ['preview_agent_card'] },
  'GET /agents/:agentId/delegations': { tools: ['list_agent_delegations'] },
  'GET /agents/:agentId/peers': { tools: ['list_agent_peers'] },
  'POST /agents/:agentId/peers': {
    tools: [
      'connect_agent_peer',
      'import_external_agent',
      'import_agent_from_card',
    ],
  },
  'GET /agents/:agentId/peers/candidates': { tools: ['list_peer_candidates'] },
  'POST /agents/:agentId/peers/preview': { tools: ['preview_agent_card'] },
  'GET /agents/:agentId/peers/state': { tools: ['list_agent_peers'] },
  'DELETE /agents/:agentId/peers/:peerId': { tools: ['remove_agent_peer'] },
  'POST /agents/:agentId/peers/:peerId/refresh': {
    tools: ['refresh_agent_peer'],
  },
  'PUT /agents/:agentId/peers/:peerId/visitors': {
    tools: ['set_agent_peer_visitors'],
  },

  // Templates
  'GET /templates': { tools: ['list_templates'] },
  'POST /templates': { tools: ['create_template'] },
  'GET /templates/:id': { tools: ['get_template'] },
  'PUT /templates/:id': { tools: ['update_template'] },
  'DELETE /templates/:id': { tools: ['delete_template'] },
  'PUT /templates/:id/audience': { tools: ['set_template_audience'] },
  'PUT /templates/:id/mcps': { tools: ['set_template_mcps'] },
  'PUT /templates/:id/skills': { tools: ['set_template_skills'] },
  'PUT /templates/:id/tools': { tools: ['set_template_tools'] },
  'GET /templates/:id/download': { tools: ['export_template'] },
  'GET /templates/:id/files': { tools: ['list_template_files'] },
  'GET /templates/:id/files/content': { tools: ['read_template_file'] },
  'PUT /templates/:id/files/content': { tools: ['write_template_file'] },
  'POST /templates/:id/files/upload': {
    consoleOnly:
      'Uploads a folder picked from the person’s machine; write_template_file changes one file from the chat.',
  },
  'POST /templates/install': {
    consoleOnly:
      'Installs from a zip picked from the person’s machine; install_template_from_git installs from a repository instead.',
  },
  'POST /templates/install/preview': {
    consoleOnly:
      'Previews a zip picked from the person’s machine; preview_template_install_from_git previews a repository instead.',
  },
  'POST /templates/install/from-git': { tools: ['install_template_from_git'] },
  'POST /templates/install/from-git/preview': {
    tools: ['preview_template_install_from_git'],
  },

  // Skills
  'GET /skills': { tools: ['list_skills'] },
  'POST /skills': { tools: ['create_skill'] },
  'POST /skills/import': { tools: ['import_skill'] },
  'POST /skills/import-url': { tools: ['import_skill_from_url'] },
  'GET /skills/name-available': {
    consoleOnly:
      'The skill form asks whether a name is free as the person types; create_skill and update_skill answer a taken name themselves.',
  },
  'GET /skills/order': {
    consoleOnly:
      'The display order with the version the Skills page sends back when a drag is saved; reorder_skills reads that version itself and answers with the new order.',
  },
  'PATCH /skills/order': { tools: ['reorder_skills'] },
  'GET /skills/search': { tools: ['search_skills'] },
  'GET /skills/sources': { tools: ['search_skills'] },
  'GET /skills/:id': { tools: ['get_skill'] },
  'PUT /skills/:id': { tools: ['update_skill'] },
  'DELETE /skills/:id': { tools: ['delete_skill'] },
  'GET /skills/:id/agents': { tools: ['list_skill_agents'] },

  // LLM credentials
  'GET /llms': { tools: ['list_llms'] },
  'POST /llms': { tools: ['create_llm'] },
  'GET /llms/:id': { tools: ['get_llm'] },
  'PUT /llms/:id': { tools: ['update_llm'] },
  'DELETE /llms/:id': { tools: ['delete_llm'] },
  'POST /llms/:id/health-check': { tools: ['health_check_llm'] },
  'GET /llms/:id/usage': { tools: ['llm_usage'] },

  // MCP servers
  'GET /mcp-servers': { tools: ['list_mcp_servers'] },
  'POST /mcp-servers': { tools: ['register_mcp_server'] },
  'GET /mcp-servers/tools': {
    gap: 'RANCH-135: a tool that lists the tools of the Ranch server by name, which set_template_tools and a custom assistant pick take',
  },
  'GET /mcp-servers/:id': { tools: ['get_mcp_server'] },
  'PATCH /mcp-servers/:id': { tools: ['update_mcp_server'] },
  'DELETE /mcp-servers/:id': { tools: ['delete_mcp_server'] },

  // Knowledge
  'GET /knowledges': { tools: ['list_knowledges'] },
  'POST /knowledges': { tools: ['create_knowledge'] },
  'GET /knowledges/status': { tools: ['get_knowledge_status'] },
  'GET /knowledges/:id': { tools: ['get_knowledge'] },
  'PUT /knowledges/:id': {
    tools: ['update_knowledge', 'set_knowledge_reader_access'],
  },
  'DELETE /knowledges/:id': { tools: ['delete_knowledge'] },
  'GET /knowledges/:id/graph': {
    gap: 'RANCH-135: a tool that reads the entities and relations around a label (list_knowledge_graph_labels has nothing to follow it)',
  },
  'GET /knowledges/:id/graph/labels': {
    tools: ['list_knowledge_graph_labels'],
  },
  'POST /knowledges/:id/index': { tools: ['index_knowledge'] },
  'GET /knowledges/:id/overview': { tools: ['get_knowledge_overview'] },
  'POST /knowledges/:id/query': {
    gap: 'RANCH-135: an operator’s test question to one knowledge base by id (query_knowledge answers only from the calling agent’s own bases)',
  },

  // Knowledge: sources
  'GET /knowledges/:knowledgeId/sources': { tools: ['list_knowledge_sources'] },
  'POST /knowledges/:knowledgeId/sources': { tools: ['add_knowledge_source'] },
  'GET /knowledges/:knowledgeId/sources/export': {
    consoleOnly:
      'Streams the selected sources to the browser as one zip; a file cannot travel through a chat.',
  },
  'POST /knowledges/:knowledgeId/sources/files': {
    consoleOnly:
      'Uploads documents picked from the person’s machine; add_knowledge_source adds an address or a text from the chat.',
  },
  'POST /knowledges/:knowledgeId/sources/from-archive': {
    consoleOnly:
      'Uploads a zip of documents picked from the person’s machine, up to several gigabytes.',
  },
  'POST /knowledges/:knowledgeId/sources/from-sitemap': {
    tools: ['add_knowledge_sources_from_sitemap'],
  },
  'GET /knowledges/:knowledgeId/sources/imports': {
    tools: ['list_knowledge_imports'],
  },
  'DELETE /knowledges/:knowledgeId/sources/:sourceId': {
    tools: ['delete_knowledge_source'],
  },
  'GET /knowledges/:knowledgeId/sources/:sourceId/content': {
    consoleOnly:
      'Streams the stored document to the browser to show or save, whatever its format; a file cannot travel through a chat.',
  },
  'POST /knowledges/:knowledgeId/sources/:sourceId/extract': {
    tools: ['extract_knowledge_source'],
  },
  'POST /knowledges/:knowledgeId/sources/:sourceId/reindex': {
    tools: ['reindex_knowledge_source'],
  },

  // Paddock
  'GET /paddock-evaluations': { tools: ['list_paddock_evaluations'] },
  'POST /paddock-evaluations': { tools: ['run_paddock_evaluation'] },
  'GET /paddock-evaluations/:id': { tools: ['get_paddock_evaluation'] },
  'POST /paddock-evaluations/:id/abort': {
    tools: ['abort_paddock_evaluation'],
  },
  'GET /paddock-evaluations/:id/logs': {
    tools: ['get_paddock_evaluation_logs'],
  },
  'GET /paddock-evaluations/:id/report': {
    tools: ['get_paddock_evaluation_report'],
  },
  'POST /paddock-evaluations/:id/rerun': {
    tools: ['rerun_paddock_evaluation'],
  },
  'GET /paddock-evaluations/:id/scenarios/:scenarioId': {
    tools: ['get_paddock_evaluation_scenario_result'],
  },
  'GET /paddock-evaluations/:id/trace': {
    tools: ['get_paddock_evaluation_trace'],
  },
  'GET /paddock-scenarios': {
    tools: ['list_paddock_scenarios', 'list_agent_paddock_scenarios'],
  },
  'POST /paddock-scenarios': { tools: ['create_paddock_scenario'] },
  'POST /paddock-scenarios/generate': { tools: ['generate_paddock_scenarios'] },
  'GET /paddock-scenarios/:id': { tools: ['get_paddock_scenario'] },
  'PATCH /paddock-scenarios/:id': { tools: ['update_paddock_scenario'] },
  'DELETE /paddock-scenarios/:id': { tools: ['delete_paddock_scenario'] },

  // Chats
  'GET /chats': { tools: ['list_chats'] },
  'POST /chats/sync': { tools: ['sync_chats'] },
  'GET /chats/:id': { tools: ['get_chat'] },
  'GET /chats/:id/export': { tools: ['export_chat'] },
  'GET /chats/:id/feedback': { tools: ['get_chat_messages'] },
  'POST /chats/:id/feedback': {
    consoleOnly:
      'A rating is a person’s own judgment of an answer, given on the message they are reading; an agent does not write the ratings that agents are measured by.',
  },
  'GET /chats/:id/feedback/others': { tools: ['get_chat_messages'] },
  'DELETE /chats/:id/feedback/:messageId': {
    consoleOnly:
      'Takes back the person’s own rating of an answer; an agent does not write or remove the ratings that agents are measured by.',
  },
  'GET /chats/:id/messages': { tools: ['get_chat_messages'] },
  'POST /chats/:id/summarize': { tools: ['summarize_chat'] },

  // Chats: a person's own
  'GET /me/chats': {
    gap: 'RANCH-133: a person tool that lists their own conversations (list_chats is for operators)',
  },
  'POST /me/chats/seen': {
    consoleOnly:
      'Marks that the person has the conversation on their screen now; only their browser knows that.',
  },
  'POST /me/chats/sync': {
    gap: 'RANCH-133: a person’s own-chat tools bring their list up to date themselves (sync_chats is for operators)',
  },
  'GET /me/chats/:id': {
    gap: 'RANCH-133: a person tool that shows one of their own conversations (get_chat is for operators)',
  },
  'GET /me/chats/:id/export': {
    gap: 'RANCH-133: a person tool that points to the download of their own conversation (export_chat is for operators)',
  },
  'GET /me/chats/:id/feedback': {
    gap: 'RANCH-133: a person tool that reads their own conversation with the ratings they gave (get_chat_messages is for operators)',
  },
  'POST /me/chats/:id/feedback': {
    consoleOnly:
      'A rating is the person’s own judgment of an answer, given on the message itself; the agent that answered does not rate its own answers.',
  },
  'DELETE /me/chats/:id/feedback/:messageId': {
    consoleOnly:
      'Takes back the person’s own rating of an answer; the agent that answered does not touch the ratings of its own answers.',
  },
  'GET /me/chats/:id/messages': {
    gap: 'RANCH-133: a person tool that reads the messages of their own conversation (get_chat_messages is for operators)',
  },

  // Statistics and growth
  'GET /me/stats': { tools: ['get_my_stats'] },
  'GET /stats/installation': { tools: ['get_installation_stats'] },
  'GET /growth': { tools: ['get_growth'] },
  'POST /growth/activities': { tools: ['log_growth_activity'] },
  'PATCH /growth/activities/:id': {
    gap: 'RANCH-134: a tool that changes a logged growth activity',
  },
  'DELETE /growth/activities/:id': {
    gap: 'RANCH-134: a tool that removes a logged growth activity',
  },
  'POST /growth/collect': {
    gap: 'RANCH-134: a tool that starts collecting the growth figures now',
  },
  'GET /growth/export.csv': {
    consoleOnly:
      'Sends the weekly tracker to the browser as a CSV file; get_growth answers the figures and a week’s row in the chat.',
  },
  'PUT /growth/goal': {
    gap: 'RANCH-134: a tool that sets the growth goal (dates and target)',
  },
  'PATCH /growth/weeks/:monday': {
    gap: 'RANCH-134: a tool that sets a week’s plan or note in the growth tracker',
  },

  // Browser sessions and integrations
  'GET /browser/sessions': { tools: ['browser_session_list'] },
  'POST /browser/sessions': { tools: ['browser_session_open'] },
  'GET /browser/sessions/:id': { tools: ['browser_session_list'] },
  'DELETE /browser/sessions/:id': {
    gap: 'RANCH-135: a tool that deletes a browser session with its profile (browser_session_close only leaves it idle)',
  },
  'POST /browser/sessions/:id/reset': { tools: ['browser_session_reset'] },
  'POST /browser/sessions/:id/status': {
    tools: ['browser_session_set_status'],
  },
  'POST /browser/sessions/:id/vnc-url': {
    tools: ['browser_session_login_url'],
  },
  'POST /browser/extension/token': {
    consoleOnly:
      'Mints the long-lived token the browser extension keeps; a credential goes to the person’s browser and is never said in a chat.',
  },
  'GET /integrations/catalogue': { tools: ['list_integration_catalogue'] },
  'GET /integrations/accounts': { tools: ['list_integration_accounts'] },
  'POST /integrations/accounts': { tools: ['create_integration_account'] },
  'GET /integrations/accounts/:id': { tools: ['list_integration_accounts'] },
  'DELETE /integrations/accounts/:id': {
    tools: ['delete_integration_account'],
  },
  'POST /integrations/accounts/:id/import-cookies': {
    consoleOnly:
      'Takes the cookies the person exported from their own browser; a signed-in session is a credential and does not pass through a chat.',
  },
  'POST /integrations/accounts/:id/login': {
    tools: ['request_integration_login'],
  },
  'POST /integrations/accounts/:id/secret': {
    consoleOnly:
      'The person types the credential of the account into the console; a secret said in a chat stays in the conversation.',
  },
  'POST /integrations/extension/token': {
    consoleOnly:
      'Mints the long-lived token the browser extension keeps; a credential goes to the person’s browser and is never said in a chat.',
  },

  // Users
  'GET /users': { tools: ['list_users'] },
  'POST /users': { tools: ['create_user'] },
  'GET /users/:id': { tools: ['get_user'] },
  'PUT /users/:id': { tools: ['update_user'] },
  'DELETE /users/:id': { tools: ['delete_user'] },
  'PUT /users/:id/role': { tools: ['set_user_role'] },
  'GET /users/:id/agent-access': { tools: ['get_user_agent_access'] },
  'PUT /users/:id/agent-access': { tools: ['set_user_agent_access'] },
  'GET /users/:id/agent-quota': { tools: ['get_user_agent_quota'] },
  'PUT /users/:id/agent-quota': { tools: ['set_user_agent_quota'] },
  'DELETE /users/:id/agent-quota': { tools: ['set_user_agent_quota'] },
  'GET /users/:id/template-access': { tools: ['get_user_templates'] },
  'PUT /users/:id/template-access': { tools: ['set_user_templates'] },
  'GET /role-offer': {
    gap: 'RANCH-135: a tool that reads what the User role gets: its agent quota, the templates for Users and the accounts that differ',
  },
  'PUT /role-offer/quota': { tools: ['set_role_agent_quota'] },

  // Users: what the assistant offers
  'GET /assistant-access': { tools: ['get_assistant_access'] },
  'GET /assistant-access/catalog': {
    gap: 'RANCH-135: a tool that lists the assistant’s abilities by name and area, which a custom pick takes',
  },
  'PUT /assistant-access/roles/:role': { tools: ['set_assistant_role_access'] },
  'GET /me/assistant-access': { tools: ['get_my_assistant_access'] },
  'GET /users/:id/assistant-access': { tools: ['get_user_assistant_access'] },
  'PUT /users/:id/assistant-access': { tools: ['set_user_assistant_access'] },
  'DELETE /users/:id/assistant-access': {
    tools: ['reset_user_assistant_access'],
  },

  // API keys and connected clients
  'GET /api-keys': { tools: ['list_api_keys'] },
  'POST /api-keys': { tools: ['create_api_key'] },
  'DELETE /api-keys/:id': { tools: ['revoke_api_key'] },
  'GET /mcp-connections': { tools: ['list_mcp_connections'] },
  'DELETE /mcp-connections/:id': { tools: ['revoke_mcp_connection'] },
  'GET /me/mcp-connections': { tools: ['list_my_mcp_connections'] },
  'POST /me/mcp-connections': {
    consoleOnly:
      'The key of a new connection is shown once in the console; a key said in a chat stays in the conversation.',
  },
  'DELETE /me/mcp-connections/:id': { tools: ['revoke_my_mcp_connection'] },

  // Settings
  'GET /settings': { tools: ['list_settings'] },
  'POST /settings/github/check': { tools: ['check_github_token'] },
  'GET /settings/:group': { tools: ['list_settings'] },
  'GET /settings/:group/:name': { tools: ['get_setting'] },
  'PUT /settings/:group/:name': { tools: ['upsert_setting'] },
  'DELETE /settings/:group/:name': { tools: ['delete_setting'] },

  // Platform: the Ranch assistant, start and upgrade
  'GET /rancher/status': { tools: ['get_rancher_status'] },
  'POST /rancher/agent': {
    consoleOnly:
      'Creates the Ranch assistant at the end of setup: it would have to call the tool that creates it, and once it exists the call changes nothing.',
  },
  'GET /rancher/settings': { tools: ['get_assistant_settings'] },
  'POST /rancher/settings/apply': { tools: ['apply_settings_to_assistant'] },
  'POST /rancher/template': {
    consoleOnly:
      'Creates the template the Ranch assistant is made from, a step of setup before there is an assistant to call a tool.',
  },
  'GET /start-report': { tools: ['get_start_report'] },
  'GET /upgrade/status': { tools: ['get_upgrade_status'] },
  'POST /upgrade': { tools: ['run_upgrade'] },

  // The console's own plumbing
  'GET /auth/me': {
    consoleOnly:
      'The console asks who is signed in to draw itself; a tool call already carries the person it is made for.',
  },
  'GET /teams/:teamId/sessions/debug': {
    consoleOnly:
      'A diagnostic of the tool server’s own transport (its live session ids): the thing tools run on, not something a console page does.',
  },
};
