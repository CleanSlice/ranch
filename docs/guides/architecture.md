# Architecture

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Hetzner Cloud                        │
│                                                         │
│  ┌────────────┐  ┌────────────────┐  ┌───────────────┐  │
│  │  ArgoCD    │  │ Argo Workflows │  │  CloudNativePG│  │
│  │  (GitOps)  │  │ (Agent runs)   │  │  (PostgreSQL) │  │
│  └─────┬──────┘  └──────▲─────────┘  └───────────────┘  │
│        │ sync           │ submit                        │
│        ▼                │                               │
│  ┌──────────────────────┴──────────────────────────┐    │
│  │           Agent Manager (api)                   │    │
│  │  NestJS + Prisma + CleanSlice                   │    │
│  └─────────────────────────────────────────────────┘    │
│  ┌─────────────────┐  ┌─────────────────────────────┐   │
│  │  Dashboard (app)│  │   Admin Panel (admin)       │   │
│  │  Nuxt + Vue 3   │  │   Nuxt + Vue 3              │   │
│  └─────────────────┘  └─────────────────────────────┘   │
│                                                         │
│  ┌──────────────────────────────────────────────────┐   │
│  │  Agent Pods (dynamic, via Argo Workflows)        │   │
│  └──────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────┘
```

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | NestJS, Prisma, PostgreSQL |
| Frontend | Nuxt 4, Vue 3, Pinia, Tailwind, shadcn-vue |
| Infrastructure | Terraform, Hetzner Cloud, k3s |
| Deployment | ArgoCD (GitOps), Argo Workflows |
| Runtime | Bun |
| Monorepo | Turborepo |

## Project Structure

```
ranch/
├── api/                  # NestJS backend
│   └── src/slices/
│       ├── agent/        #   agent, file, pod, secret, template, templateFile, peer
│       ├── aws/          #   AWS-backed integrations (S3, etc.)
│       ├── bridle/       #   chat (sessions, messages, streaming)
│       ├── browser/      #   shared browser-pool sessions and VNC 2FA handoff
│       ├── chat/         #   chat session index, calibration, and activity
│       ├── growth/       #   daily growth metrics (stars, traffic, analytics, npm)
│       ├── integration/  #   user-connected external service accounts
│       ├── llm/          #   LLM provider config
│       ├── log/          #   Agent logs
│       ├── mcp/          #   MCP runtime hosted at /mcp/*
│       ├── mcpServer/    #   MCP server registry
│       ├── paddock/      #   evaluation scenarios and runs
│       ├── rancher/      #   Per-tenant ranch (workspace) management
│       ├── reins/        #   knowledge / RAG (knowledge, source, lightrag)
│       ├── setting/      #   System settings
│       ├── setup/        #   prisma, init, health
│       ├── skill/        #   Reusable agent skills
│       ├── stats/        #   installation and user statistics
│       ├── upgrade/      #   instance and platform upgrades
│       ├── usage/        #   Usage metering
│       ├── user/         #   auth + user
│       └── workflow/     #   Argo Workflows integration
├── app/                  # Nuxt user dashboard
│   └── slices/           #   agent, analytics, bridle, chat, common, profile, seo,
│                         #   setup, share, template, user
├── admin/                # Nuxt admin panel
│   └── slices/           #   agent (incl. peer), bridle, chat, common, growth, llm, mcpServer,
│                         #   paddock, rancher, reins, sessions, setting, setup,
│                         #   share, skill, usage, user
├── cli/                  # @cleanslice/ranch — published to npm
├── rancher/              # Default agent template ("rancher" agent)
├── terraform/            # Hetzner infrastructure
│   ├── modules/          #   cluster, network, bootstrap, dns, database, storage, apps
│   └── environments/     #   dev, prod, dreamvention (+ your custom env)
├── k8s/                  # Kubernetes manifests
│   ├── argocd/           #   App-of-apps
│   ├── infrastructure/   #   Argo Workflows, CNPG, database
│   ├── platform/         #   api, app, admin deployments
│   ├── templates/        #   Argo WorkflowTemplate + RBAC for agents
│   ├── local/            #   Local k3d-only manifests (CoreDNS host alias, etc.)
│   └── deploy/           #   Deploy hooks
└── .github/workflows/    # CI/CD
```
