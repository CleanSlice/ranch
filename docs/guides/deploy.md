# Deploy

## Deploy to Hetzner Cloud

> 📘 Full Terraform guide (remote state backend, environments, imports, DNS, gotchas):
> [`terraform/README.md`](../../terraform/README.md)

### 1. Create Your Environment

```bash
# Copy the dev template
cp -r terraform/environments/dev terraform/environments/myenv

# Edit variables
vi terraform/environments/myenv/terraform.tfvars.example
# Copy and fill in your values:
cp terraform/environments/myenv/terraform.tfvars.example terraform/environments/myenv/terraform.tfvars
```

Required variables in `terraform.tfvars`:

```hcl
hcloud_token        = "your-hetzner-api-token"
domain              = "ranch.yourdomain.com"
admin_ip            = "YOUR_IP/32"          # curl ifconfig.me
ssh_public_key_path = "~/.ssh/id_ed25519.pub"
```

### 2. Create MicroOS Snapshots (first time only)

The k3s cluster requires MicroOS snapshots on Hetzner:

```bash
brew install packer   # if not installed

# Download and build snapshots
cd /tmp
curl -sLO https://raw.githubusercontent.com/kube-hetzner/terraform-hcloud-kube-hetzner/master/packer-template/hcloud-microos-snapshots.pkr.hcl
packer init hcloud-microos-snapshots.pkr.hcl
HCLOUD_TOKEN="your-token" packer build hcloud-microos-snapshots.pkr.hcl
```

### 3. Provision Infrastructure

```bash
make infra-init ENV=myenv    # Download providers
make infra-plan ENV=myenv    # Preview changes
make infra-apply ENV=myenv   # Create cluster (~5-10 min)
```

This creates:
- k3s cluster with Traefik ingress and cert-manager
- VPC + Firewall
- Load Balancer

### 4. Get Kubeconfig

```bash
make kubeconfig ENV=myenv
export KUBECONFIG=~/.kube/ranch-myenv
kubectl get nodes
```

### 5. Install Platform Services

```bash
# Add Helm repos
helm repo add argo https://argoproj.github.io/argo-helm
helm repo add cnpg https://cloudnative-pg.github.io/charts
helm repo update

# Install ArgoCD
helm install argocd argo/argo-cd \
  --namespace argocd --create-namespace \
  --set server.ingress.enabled=true \
  --set server.ingress.ingressClassName=traefik \
  --set "server.ingress.hosts[0]=argocd.ranch.yourdomain.com"

# Install Argo Workflows
helm install argo-workflows argo/argo-workflows \
  --namespace argo --create-namespace

# Install CloudNativePG
helm install cnpg cnpg/cloudnative-pg \
  --namespace cnpg-system --create-namespace

# Create namespaces
kubectl create namespace platform
kubectl create namespace agents
```

### 6. Configure DNS

Ranch ships five public services behind one shared Hetzner Load Balancer.
You need an **A record per subdomain** at your DNS provider — the records
themselves are not managed by Terraform (intentional: keeps the DNS zone
your single source of truth and lets you change provider without touching
the platform module).

**Required A records** — point each at the same Load Balancer IP:

| Subdomain                       | Serves                       | Required? |
|---------------------------------|------------------------------|-----------|
| `ranch.yourdomain.com`          | App (root, end-user UI)      | yes       |
| `api.ranch.yourdomain.com`      | NestJS API                   | yes       |
| `admin.ranch.yourdomain.com`    | Admin panel (Nuxt)           | yes       |
| `argocd.ranch.yourdomain.com`   | ArgoCD UI                    | yes       |
| `browser.ranch.yourdomain.com`  | Browser-pool live VNC view   | yes — agents send users this URL for manual logins (Instagram, Meta Ads, etc.). Without it, every site that needs an interactive login is unreachable. |

Get the Load Balancer IP after `terraform apply`:

```bash
kubectl get svc -n traefik traefik -o jsonpath='{.status.loadBalancer.ingress[0].ip}'
# or, equivalently, ask Terraform:
terraform -chdir=terraform/environments/<env> output dns_records_needed
```

The `dns_records_needed` output lists every subdomain that needs a record
and the IP to point it at — keep this in sync if you ever add a new
public-facing ingress (otherwise `cert-manager` will spin forever on a
challenge that can't resolve).

**Propagation**: 1–5 min typical (set TTL=300). `cert-manager` then
issues a Let's Encrypt cert automatically via the HTTP-01 challenge —
the first hit to `https://<subdomain>/` after propagation triggers it.

**Smoke test once propagated**:

```bash
for sub in "" api. admin. argocd. browser.; do
  host="${sub}ranch.yourdomain.com"
  printf "%-45s " "$host"
  curl -sS -o /dev/null -w "%{http_code}\n" "https://$host/" --max-time 5 || echo "(timeout)"
done
```

All five should return a non-zero HTTP code (200/301/302/401 are all fine —
means the cert handshake succeeded and Traefik routed the request).

### 7. Connect ArgoCD to Repository

```bash
# Get ArgoCD password
make argocd-password

# Login to ArgoCD UI at https://argocd.ranch.yourdomain.com
# Username: admin
# Password: <output from above>

# Deploy app-of-apps
make deploy
```

### 8. Create Secrets

```bash
make k8s-secrets   # Interactive — will ask for DATABASE_URL
```

The target also writes `JWT_SECRET`, the secret the API signs every token
with, into `ranch-api-env`: generated on the first run, and kept as the
cluster holds it on every later one.

An installation whose `ranch-api-env` was created before the target wrote
that key has none, and its API will not start on a new image until it does.
This adds the key and leaves the others as they are:

```bash
kubectl -n platform patch secret ranch-api-env --type merge \
  -p "{\"stringData\":{\"JWT_SECRET\":\"$(openssl rand -hex 32 | tr -d '\r\n')\"}}"
```

Then restart the API, and every agent after it: tokens signed before stop
working ([secret rotation, "The signing secret"](../operations/secret-rotation.md#the-signing-secret)).

**The signing secret is required.** A released API (any built image) does not
start when `JWT_SECRET` is missing, empty, or a value printed in this
repository. It exits with one line that names the setting. A run from source
(`bun run dev`) keeps working without one and says so in its log.

The plain manifests in `k8s/deploy` do not use `ranch-api-env`: the API and
the browser pool read `JWT_SECRET`, `BRIDLE_API_KEY` and `BROWSER_POOL_TOKEN`
from the secret `ranch-secrets`, which no manifest creates. Terraform creates
it from `TF_VAR_jwt_secret` and its siblings
([`terraform/README.md`](../../terraform/README.md)). Without Terraform, this
creates it with generated values:

```bash
gen() { openssl rand -hex 32 | tr -d '\r\n'; }
kubectl -n platform create secret generic ranch-secrets \
  --from-literal=JWT_SECRET="$(gen)" \
  --from-literal=BRIDLE_API_KEY="$(gen)" \
  --from-literal=BROWSER_POOL_TOKEN="$(gen)"
```

`create` refuses when the secret exists, so it cannot replace a signing
secret that is in use. `BRIDLE_API_KEY` is the hub key: agents are given it
from Settings → Bridle, so the same value is typed there
([secret rotation, "The hub key"](../operations/secret-rotation.md#the-hub-key)).
Replacing the signing secret later ends every token it signed:
[secret rotation, "The signing secret"](../operations/secret-rotation.md#the-signing-secret).

### 9. Addresses the API may call

The API fetches addresses people give it: a knowledge page or a sitemap, the
card of an outside agent, a tool server and its sign-in, a template
repository. Each must be **`https`, without credentials in the address, on a
host that resolves to a public address**. A redirect is held to the same
rule, and the call is made at the address that was checked. A refusal says
which of these failed and, for a host inside your network, where to allow it.

The one exception is the Owner's **internal host list** (Settings → Internal
hosts, the setting `security.internal_hosts`): hosts inside this
installation's network that the API may call all the same, over `http` as
well. Only the Owner writes it. An entry is a host name or an address,
with a port when only that port is meant (`wiki.example.com`,
`10.0.0.7:9000`): no scheme, no path, no pattern. At its first start on this
version the API puts its own hosts on the list (its tool endpoint and the
built-in tool servers as they are stored), so they keep working.

The list covers what a person typed. An address read out of a fetched
document (the interface on an agent's card, the endpoints a sign-in document
names, a page a sitemap lists) is covered only when the document itself came
from a listed host and names that same host. A tool server that a template's
manifest names is never covered: where it is inside your network, an Owner or
an Admin registers it by hand.

Addresses stored before this rule are not rewritten and not removed. The
**start report** names the ones that no longer pass: in the API log at start,
on `GET /start-report` (Owner), and through the assistant's
`get_start_report`. Each line names a row by its id and host, never by its
address:

- a tool server whose address is refused is still handed to its agents; the
  API does not probe it or run its sign-in until the address passes or the
  Owner lists its host;
- an outside agent whose card or interface address is refused is not asked
  anything until it is connected again by an address that passes, or the
  Owner lists its host;
- a knowledge source whose address is refused says so in its index error. A
  page that a sitemap added before this version, on a host inside your
  network, is fetched again once that sitemap is added again from the listed
  host.

A template repository is cloned over `https` only, without credentials in
the address. A run from source (`bun run dev`) may also call the developer's
own machine over `http`, and clone over `ssh`.

#### The cluster's certificate

The API checks the certificate of the cluster API it talks to, and no setting
switches that off. A cluster with a certificate authority of its own is given
that authority: mount the certificate and point `NODE_EXTRA_CA_CERTS` at it.
The recipes in `k8s/` and `terraform/` already point it at the service
account's `ca.crt`, which is all a cluster needs when the API runs inside it.

`KUBE_INSECURE=true` is honoured only by a run from source, for a local
cluster whose certificate nothing on the developer's machine trusts, and the
start report names it when it is on. A released image does not honour it and
says so in its start report. The stored setting
`infrastructure.kube_skip_tls_verify` is no longer read: an installation that
had set it to `true` is told in the start report, and may lose pod status,
logs and knowledge instances until the authority is supplied. The Owner
removes the row with `delete_setting`, which also ends the line.

#### A messenger bot's token

A bot token is checked with Telegram (`https://api.telegram.org`) before it
is saved, so the API needs a way out to that host: without one a save answers
`CHANNEL_CHECK_UNREACHABLE` and stores nothing. `CHANNEL_CHECK_TELEGRAM_API`
puts a stand-in in Telegram's place for local checks. It is honoured only by
a run from source and only for an address on the same machine (`localhost`,
`127.0.0.0/8`, `::1`), and the start report names it when it is in force. A
released image does not honour it and says so in its start report.

#### A runtime's own token

Every agent pod holds two credentials: the hub key, which is one value for
the whole installation, and its agent's own token (`RANCH_API_TOKEN`). On
the hub socket and on the service routes a runtime calls (usage, saved
sign-ins, tool-server sign-in, browser sessions) the API asks for the hub
key and, beside it, takes the agent from that token: a call that names
another agent is refused, and a browser session or a person's sign-in is
opened only for the person whose message the runtime is answering.

A runtime built before this sends the hub key alone. It keeps working, and
which agent it is, and for whom it acts, is still taken on its word. The
start report names each such agent once per run of the API (`hub_key_alone`).
A later release refuses the key alone; its release notes say so. Before upgrading to it,
deploy the agents the report names again on a runtime that sends the token,
and wait for a start report without those lines.

A runtime that does send a token is judged by it: one that has expired, was
signed with another signing secret or is not an agent's own token is refused
(`401 AGENT_TOKEN_REFUSED`), on the routes and on the hub socket, and is
not let in on the key instead. Deploy that agent again from Ranch, which
issues it a new token.

## Forking for Your Organization

Ranch is designed to be forked per-organization:

```bash
# 1. Fork CleanSlice/ranch → YourOrg/ranch

# 2. Clone your fork
git clone git@github.com:YourOrg/ranch.git
cd ranch

# 3. Add upstream
git remote add upstream git@github.com:CleanSlice/ranch.git

# 4. Create your environment
cp -r terraform/environments/dev terraform/environments/yourenv

# 5. Customize k8s manifests
# - k8s/argocd/app-of-apps.yaml → change repoURL to YourOrg/ranch
# - k8s/platform/*/ingress.yaml → change hostnames
# - k8s/platform/*/deployment.yaml → change image registry
# - Makefile → change ENV default

# 6. Sync upstream changes
git fetch upstream
git merge upstream/main
git push origin main
```

## Cluster Management

```bash
make k8s-status       # Show nodes, pods, ArgoCD apps
make k8s-logs-api     # Tail API logs
make argocd-password  # Get ArgoCD admin password
make infra-destroy ENV=myenv   # Tear down infrastructure
```

## GitOps Flow

```
git push → GitHub Actions:
  ├── CI (lint + test)
  ├── Build Docker images → ghcr.io
  └── ArgoCD detects new image
        └── Syncs to cluster (zero-downtime rolling update)
```

ArgoCD manages:
- **Infrastructure** — Argo Workflows, CloudNativePG, PostgreSQL cluster
- **Platform** — API, App, Admin deployments
- **Templates** — Argo WorkflowTemplates for agent pods
