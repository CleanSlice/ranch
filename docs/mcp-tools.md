# Tools of the Ranch server

Every tool the Ranch tool server registers, as the code declares it.
This file is written by `api/src/slices/mcp/toolList.spec.ts`, which
fails when it falls behind: do not edit it by hand.

A caller is never offered all of them. Who is calling decides: see
[mcp.md](mcp.md), and [agent-tools.md](agent-tools.md) for what each
word in the "For" column admits.

219 tools.

## Agents

| Tool | What it does | For | Effect |
|---|---|---|---|
| `create_agent` | Create an agent | admin | write |
| `create_my_agent` | Create an agent of your own | person | write |
| `delete_agent` | Delete an agent | manage-agent | write, asks to confirm |
| `get_agent` | Show an agent | reader | read |
| `get_agent_built_from` | See what an agent is built from | owner | read |
| `get_agent_env` | Show the pod environment preview | manage-agent | read |
| `get_agent_limits` | Show request limits and load | manage-agent | read |
| `get_agent_logs` | Read pod logs | manage-agent | read |
| `get_agent_status` | Show live status and metrics | manage-agent | read |
| `get_cluster_capacity` | Show cluster capacity | admin | read |
| `get_my_agent_offer` | What you can create | person | read |
| `list_agent_events` | List agent events | admin | read |
| `list_agent_incidents` | List agent incidents | admin | read |
| `list_agent_limits` | List request limits of all agents | admin | read |
| `list_agent_mcps` | Show the agent's MCP servers | manage-agent | read |
| `list_agent_tools` | List the tools an agent is given | admin | read |
| `list_agents` | List agents | reader | read |
| `pin_agent` | Pin or unpin an agent | person | write |
| `restart_agent` | Restart an agent | manage-agent | write |
| `set_agent_admin` | Make an agent the Ranch admin | owner | write, asks to confirm |
| `set_agent_limits` | Set request limits | manage-agent | write, asks to confirm |
| `set_agent_visibility` | Make an agent public or private | manage-agent | write, asks to confirm |
| `set_landing_agent` | Choose the landing page’s demo agent | admin | write, asks to confirm |
| `start_agent` | Start an agent | manage-agent | write |
| `stop_agent` | Stop an agent | manage-agent | write, asks to confirm |
| `update_agent` | Update an agent | manage-agent | write |

## Agent workspace

| Tool | What it does | For | Effect |
|---|---|---|---|
| `check_agent_channels` | Check the agent's connections | manage-agent | read |
| `create_agent_file` | Create a workspace file | manage-agent | write, asks to confirm |
| `create_share_link` | Create a share link | admin | write |
| `delete_agent_file` | Delete a workspace file | manage-agent | write, asks to confirm |
| `delete_agent_secret` | Delete a secret | manage-agent | write, asks to confirm |
| `export_agent_files` | Export the workspace | manage-agent | read |
| `get_agent_channels` | Show delivery channels | manage-agent | read |
| `get_share_link` | Show the share link | admin | read |
| `import_agent_files` | Import files into a workspace | manage-agent | write, asks to confirm |
| `list_agent_files` | List workspace files | manage-agent | read |
| `list_agent_secrets` | List secret names | manage-agent | read |
| `read_agent_file` | Read a workspace file | manage-agent | read |
| `regenerate_share_link` | Regenerate the share link | admin | write, asks to confirm |
| `replace_agent_secrets` | Replace all secrets | manage-agent | write, asks to confirm |
| `revoke_share_link` | Revoke the share link | admin | write, asks to confirm |
| `set_agent_answer_rule` | Choose who the agent's bot answers | admin | write, asks to confirm |
| `set_agent_channels` | Set delivery channels | manage-agent | write |
| `set_agent_secret` | Set a secret | manage-agent | write |
| `skip_agent_file_proposal` | Skip a proposed file change | manage-agent | write |
| `sync_agent_files` | Sync files from the pod | manage-agent | write |
| `write_agent_file` | Change a workspace file | manage-agent | write, asks to confirm |

## Templates

| Tool | What it does | For | Effect |
|---|---|---|---|
| `create_template` | Create a template | admin | write |
| `delete_template` | Delete a template | admin | write, asks to confirm |
| `export_template` | Export a template | admin | read |
| `get_template` | Show a template | admin | read |
| `install_template_from_git` | Install a template from git | admin | write |
| `list_template_files` | List template files | admin | read |
| `list_templates` | List templates | admin | read |
| `preview_template_install_from_git` | Preview a git template | admin | read |
| `read_template_file` | Read a template file | admin | read |
| `restart_template_agents` | Restart every agent of a template | admin | write, asks to confirm |
| `set_template_audience` | Change who sees a template | admin | write, asks to confirm |
| `set_template_mcps` | Attach MCP servers to a template | admin | write |
| `set_template_skills` | Set template skills | admin | write |
| `set_template_tools` | Limit the tools a template hands its agents | admin | write |
| `update_template` | Update a template | admin | write |
| `write_template_file` | Write a template file | admin | write |

## Skills

| Tool | What it does | For | Effect |
|---|---|---|---|
| `create_skill` | Create a skill | admin | write |
| `delete_skill` | Delete a skill | admin | write, asks to confirm |
| `get_skill` | Show a skill | admin | read |
| `import_skill` | Import a found skill | admin | write |
| `import_skill_from_url` | Import a skill from GitHub | admin | write |
| `list_skill_agents` | Which agents use a skill | admin | read |
| `list_skills` | List skills | admin | read |
| `redeploy_skill_agents` | Redeploy agents of a skill | admin | write, asks to confirm |
| `reorder_skills` | Reorder the skills library | admin | write |
| `search_skills` | Search public skills | admin | read |
| `update_skill` | Update a skill | admin | write |

## LLM credentials

| Tool | What it does | For | Effect |
|---|---|---|---|
| `create_llm` | Create a credential | admin | write |
| `delete_llm` | Delete a credential | admin | write, asks to confirm |
| `get_llm` | Show a credential | admin | read |
| `health_check_llm` | Health-check a credential | admin | read |
| `list_llm_models` | List known models | admin | read |
| `list_llms` | List LLM credentials | admin | read |
| `llm_usage` | Usage of a credential | admin | read |
| `update_llm` | Update a credential | admin | write |

## MCP servers

| Tool | What it does | For | Effect |
|---|---|---|---|
| `delete_mcp_server` | Delete an MCP server | admin | write, asks to confirm |
| `get_mcp_server` | Show an MCP server | admin | read |
| `list_mcp_servers` | List MCP servers | admin | read |
| `list_ranch_tools` | List the tools of the Ranch server | admin | read |
| `probe_mcp_server` | Check what an MCP server offers | admin | read |
| `register_mcp_server` | Register an MCP server | admin | write |
| `start_mcp_oauth` | Start OAuth for a server | admin | write |
| `update_mcp_server` | Update or enable/disable a server | admin | write |

## Knowledge

| Tool | What it does | For | Effect |
|---|---|---|---|
| `add_knowledge_source` | Add a URL or text source | admin | write |
| `add_knowledge_sources_from_sitemap` | Add URLs from a sitemap | admin | write |
| `ask_knowledge_base` | Ask one knowledge base a test question | admin | read |
| `create_knowledge` | Create a knowledge base | admin | write |
| `delete_knowledge` | Delete a knowledge base | admin | write, asks to confirm |
| `delete_knowledge_source` | Delete a source | admin | write, asks to confirm |
| `extract_knowledge_source` | Re-extract a scanned PDF | admin | write |
| `get_knowledge` | Show a knowledge base | admin | read |
| `get_knowledge_graph` | Entities around a label | admin | read |
| `get_knowledge_overview` | Source counts and size | admin | read |
| `get_knowledge_status` | Knowledge service status | admin | read |
| `index_knowledge` | Start indexing | admin | write |
| `list_knowledge_documents` | List the documents you can read | agent | read |
| `list_knowledge_graph_labels` | Entity labels | admin | read |
| `list_knowledge_imports` | Imports in progress | admin | read |
| `list_knowledge_sources` | List sources | admin | read |
| `list_knowledges` | List knowledge bases | admin | read |
| `query_knowledge` | Ask the knowledge bases | everyone | read |
| `reindex_knowledge_source` | Retry one source | admin | write |
| `set_knowledge_reader_access` | Let readers open cited documents | admin | write, asks to confirm |
| `update_knowledge` | Update a knowledge base | admin | write |

## Settings

| Tool | What it does | For | Effect |
|---|---|---|---|
| `apply_settings_to_assistant` | Apply current settings to the assistant | owner | write, asks to confirm |
| `check_github_token` | Check the GitHub token | admin | read |
| `delete_setting` | Delete a setting | admin | write, asks to confirm |
| `get_assistant_settings` | Settings the assistant runs on | owner | read |
| `get_notification_destination` | Show where failure notifications go | admin | read |
| `get_setting` | Show one setting | admin | read |
| `list_settings` | List settings | admin | read |
| `remove_notification_destination` | Stop sending notifications | owner | write, asks to confirm |
| `send_test_notification` | Send a test notification | owner | write |
| `set_notification_destination` | Set where notifications go | owner | write |
| `upsert_setting` | Set a setting | admin | write |

## Peers (A2A)

| Tool | What it does | For | Effect |
|---|---|---|---|
| `ask_agent` | Ask a peer agent | agent | write |
| `connect_agent_peer` | Connect a peer | manage-agent | write |
| `connect_my_peer` | Connect a peer for yourself | person | write |
| `connect_my_peer_from_card` | Connect from a card I was given | person | write |
| `import_agent_from_card` | Import an agent from its card | manage-agent | write |
| `import_external_agent` | Import an external A2A agent | manage-agent | write |
| `import_my_peer_by_address` | Import a peer by address | person | write |
| `list_agent_delegations` | Recent delegations | manage-agent | read |
| `list_agent_peers` | List an agent's peers | manage-agent | read |
| `list_my_peers` | My peers | person | read |
| `list_peer_candidates` | Agents that can become peers | manage-agent | read |
| `list_ranch_agents` | Agents of this Ranch | person | read |
| `preview_agent_card` | Preview an agent's card | manage-agent | read |
| `preview_agent_card_by_address` | Preview a card by address | person | read |
| `refresh_agent_peer` | Refresh a peer's card | manage-agent | write |
| `remove_agent_peer` | Remove a peer | manage-agent | write, asks to confirm |
| `remove_my_peer` | Remove one of my peers | person | write, asks to confirm |
| `set_agent_peer_visitors` | Open a peer to visitors | manage-agent | write, asks to confirm |

## Paddock

| Tool | What it does | For | Effect |
|---|---|---|---|
| `abort_paddock_evaluation` | Abort an evaluation | admin | write, asks to confirm |
| `create_paddock_scenario` | Create a scenario | admin | write |
| `delete_paddock_scenario` | Delete a scenario | admin | write, asks to confirm |
| `generate_paddock_scenarios` | Generate scenarios from a description | admin | write |
| `get_paddock_evaluation` | Show an evaluation | admin | read |
| `get_paddock_evaluation_logs` | Evaluation logs | admin | read |
| `get_paddock_evaluation_report` | Evaluation report | admin | read |
| `get_paddock_evaluation_scenario_result` | One scenario's result | admin | read |
| `get_paddock_evaluation_trace` | Evaluation trace | admin | read |
| `get_paddock_scenario` | Show a scenario | admin | read |
| `list_agent_paddock_scenarios` | Scenarios of an agent | admin | read |
| `list_paddock_evaluations` | List evaluations | admin | read |
| `list_paddock_scenarios` | List paddock scenarios | admin | read |
| `rerun_paddock_evaluation` | Rerun an evaluation | admin | write |
| `run_paddock_evaluation` | Run an evaluation | admin | write |
| `update_paddock_scenario` | Update a scenario | admin | write |

## Users & API keys

| Tool | What it does | For | Effect |
|---|---|---|---|
| `create_api_key` | Create an API key | admin | write |
| `create_user` | Create a user | admin | write |
| `delete_user` | Remove a user | owner | write, asks to confirm |
| `get_assistant_access` | Show who can use the assistant | owner | read |
| `get_my_assistant_access` | Show what the assistant can do for me | person | read |
| `get_role_offer` | Show what the User role gets | admin | read |
| `get_user` | Show a user | admin | read |
| `get_user_agent_access` | Show a user's agent access | admin | read |
| `get_user_agent_quota` | Show a user's agent quota | admin | read |
| `get_user_assistant_access` | Show what the assistant offers a user | admin | read |
| `get_user_templates` | Show which templates a user gets | admin | read |
| `list_api_keys` | List API keys | admin | read |
| `list_assistant_abilities` | List what the assistant can do, by name | admin | read |
| `list_mcp_connections` | List everybody’s connected clients | owner | read |
| `list_my_mcp_connections` | List my connected clients | person | read |
| `list_users` | List users | admin | read |
| `reset_user_assistant_access` | Return a user to their role’s assistant setting | admin | write |
| `revoke_api_key` | Revoke an API key | admin | write, asks to confirm |
| `revoke_mcp_connection` | Revoke anybody’s connected client | owner | write, asks to confirm |
| `revoke_my_mcp_connection` | Revoke one of my connected clients | person | write, asks to confirm |
| `set_assistant_role_access` | Set what a role gets from the assistant | owner | write, asks to confirm |
| `set_role_agent_quota` | Set how many agents every user may create | admin | write |
| `set_user_agent_access` | Change a user's agent access | admin | write, asks to confirm |
| `set_user_agent_quota` | Set or reset a user's agent quota | admin | write |
| `set_user_assistant_access` | Set what the assistant offers a user | admin | write, asks to confirm |
| `set_user_role` | Set a user's role | owner | write, asks to confirm |
| `set_user_templates` | Change which templates a user gets | admin | write, asks to confirm |
| `update_user` | Update a user | admin | write |

## Chats & usage

| Tool | What it does | For | Effect |
|---|---|---|---|
| `agent_usage` | Usage of an agent | admin | read |
| `export_chat` | Export a chat | admin | read |
| `export_my_chat` | Download one of your conversations | person | read |
| `get_chat` | Show a chat | admin | read |
| `get_chat_messages` | Read chat messages | admin | read |
| `get_growth` | Growth figures | admin | read |
| `get_installation_stats` | Installation statistics | admin | read |
| `get_my_activity` | What your agents are doing | person | read |
| `get_my_chat` | Read one of your conversations | person | read |
| `get_my_stats` | Your statistics | person | read |
| `get_usage_overview` | Usage across all agents | admin | read |
| `list_chat_topics` | List chat topics | admin | read |
| `list_chats` | List chats | admin | read |
| `list_my_chats` | Your conversations | person | read |
| `log_growth_activity` | Log a growth activity | admin | write |
| `merge_chat_topics` | Merge two chat topics | admin | write, asks to confirm |
| `summarize_chat` | Summarize a chat | admin | write |
| `sync_chats` | Sync chats from runtimes | admin | write |

## Browser & integrations

| Tool | What it does | For | Effect |
|---|---|---|---|
| `browser_session_close` | Close a browser session | person | write, asks to confirm |
| `browser_session_delete` | Delete a browser session | person | write, asks to confirm |
| `browser_session_list` | List browser sessions | person | read |
| `browser_session_login_url` | Get a login link for a session | person | write |
| `browser_session_open` | Open a browser session | person | write |
| `browser_session_reset` | Reset a stuck browser session | person | write, asks to confirm |
| `browser_session_set_status` | Set a session's status | person | write |
| `create_integration_account` | Connect an integration account | person | write |
| `delete_integration_account` | Disconnect an account | person | write, asks to confirm |
| `list_integration_accounts` | My integration accounts | person | read |
| `list_integration_catalogue` | Available integrations | person | read |
| `request_integration_login` | Ask for a login | person | write |

## Attachments

| Tool | What it does | For | Effect |
|---|---|---|---|
| `query_attachment` | Ask a question about an attached file | everyone | read |

## Platform

| Tool | What it does | For | Effect |
|---|---|---|---|
| `get_rancher_status` | Rancher setup status | admin | read |
| `get_start_report` | Start report of the API | owner | read |
| `get_upgrade_status` | Ranch upgrade status | admin | read |
| `run_upgrade` | Upgrade Ranch | admin | write, asks to confirm |
