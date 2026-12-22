terraform {
  required_providers {
    kubectl = {
      source = "gavinbunney/kubectl"
    }
  }
}

variable "domain" {
  type        = string
  description = "Root hostname (e.g. ranch.cleanslice.org). app = {domain}, admin = admin.{domain}, api = api.{domain}"
}

variable "api_image" {
  type    = string
  default = "ghcr.io/cleanslice/ranch-api:latest"
}

variable "admin_image" {
  type    = string
  default = "ghcr.io/cleanslice/ranch-admin:latest"
}

variable "app_image" {
  type    = string
  default = "ghcr.io/cleanslice/ranch-app:latest"
}

variable "letsencrypt_issuer" {
  type    = string
  default = "letsencrypt-prod"
}

variable "database_url" {
  type      = string
  sensitive = true
}

# The API's signing secret (JWT_SECRET in ranch-secrets). A released API does
# not start without a private one, so what would stop it is refused here, at
# plan, before anything is applied. Length is not checked: changing a secret
# that works ends every token it signed.
variable "jwt_secret" {
  type      = string
  sensitive = true

  validation {
    condition     = trimspace(var.jwt_secret) != ""
    error_message = "jwt_secret is empty. Generate one with: openssl rand -hex 32"
  }

  validation {
    condition     = !startswith(lower(trimspace(var.jwt_secret)), "generate-with")
    error_message = "jwt_secret still holds the placeholder of terraform.tfvars.example. Generate one with: openssl rand -hex 32"
  }

  # Every value this repository prints where the signing secret goes: the list
  # the API refuses to start on (PRINTED_SIGNING_SECRETS in
  # api/src/slices/setup/startChecks/signingSecret.ts). The two are held
  # together by scripts/signing-secret-twin.test.ts. A plan that passes this
  # is also how an installation learns its secret is private without anyone
  # reading it.
  validation {
    condition = !contains([
      "dev-secret-change-me",
      "bridle-dev-secret",
      "ranch-dev-secret",
      "generate-with: openssl rand -hex 32",
      "MARKER-281-jwt",
      "test",
      "a2a-test",
      "handover-test-secret",
      "acting-party-test-secret",
      "not-ours",
      "not-the-api-secret",
    ], trimspace(var.jwt_secret))
    error_message = "jwt_secret is a value printed in the Ranch repository, which anyone can read. Generate one with: openssl rand -hex 32"
  }
}

# Seals the stored secrets in the database (RANCH_SECRETS_KEY,
# docs/operations/sealed-secrets.md). Optional: empty leaves the installation
# as it is. Once a database is sealed with a key, the API does not start
# without it, so this value is not taken out or changed by an edit here:
# going back and rotating are in that document.
variable "secrets_key" {
  type      = string
  sensitive = true
  default   = ""

  validation {
    condition     = var.secrets_key == "" || can(regex("^[A-Za-z0-9+/]{43}=$", var.secrets_key))
    error_message = "secrets_key is not 32 bytes in base64. Generate one with: openssl rand -base64 32"
  }

}

variable "bridle_api_key" {
  type      = string
  sensitive = true
}

variable "browser_pool_token" {
  type        = string
  sensitive   = true
  description = "Shared secret for the browserless StatefulSet. Read by both ranch-api (URL minting) and the browser-pool pod (request auth). Generate with `openssl rand -hex 32`."
}

variable "ghcr_username" {
  type = string
}

variable "ghcr_pat" {
  type      = string
  sensitive = true
}

locals {
  api_host   = "api.${var.domain}"
  admin_host = "admin.${var.domain}"
  app_host   = var.domain
  cors_origin = join(",", [
    "https://${local.app_host}",
    "https://${local.admin_host}",
  ])

  dockerconfigjson = base64encode(jsonencode({
    auths = {
      "ghcr.io" = {
        username = var.ghcr_username
        password = var.ghcr_pat
        email    = "${var.ghcr_username}@users.noreply.github.com"
        auth     = base64encode("${var.ghcr_username}:${var.ghcr_pat}")
      }
    }
  }))
}

# ---------------------------------------------------------------------
# Secrets
# ---------------------------------------------------------------------

resource "kubectl_manifest" "ghcr_pull_secret" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Secret
    metadata:
      name: ghcr
      namespace: platform
    type: kubernetes.io/dockerconfigjson
    data:
      .dockerconfigjson: ${local.dockerconfigjson}
  YAML
}

resource "kubectl_manifest" "ghcr_pull_secret_agents" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Secret
    metadata:
      name: ghcr
      namespace: agents
    type: kubernetes.io/dockerconfigjson
    data:
      .dockerconfigjson: ${local.dockerconfigjson}
  YAML
}

resource "kubectl_manifest" "ranch_secrets" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Secret
    metadata:
      name: ranch-secrets
      namespace: platform
    type: Opaque
    data:
      JWT_SECRET: ${base64encode(var.jwt_secret)}
      BRIDLE_API_KEY: ${base64encode(var.bridle_api_key)}
      BROWSER_POOL_TOKEN: ${base64encode(var.browser_pool_token)}
  YAML
}

# A secret of its own, so that an installation without a key has none, and
# the API's reference to it is optional.
resource "kubectl_manifest" "ranch_secrets_key" {
  count = var.secrets_key == "" ? 0 : 1

  yaml_body = <<-YAML
    apiVersion: v1
    kind: Secret
    metadata:
      name: ranch-secrets-key
      namespace: platform
    type: Opaque
    data:
      RANCH_SECRETS_KEY: ${base64encode(var.secrets_key)}
  YAML
}

resource "kubectl_manifest" "ranch_external_db" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Secret
    metadata:
      name: ranch-external-db
      namespace: platform
    type: Opaque
    data:
      uri: ${base64encode(var.database_url)}
  YAML
}

# ---------------------------------------------------------------------
# Agents namespace: ServiceAccount + Role + RoleBinding for workflows
# ---------------------------------------------------------------------

resource "kubectl_manifest" "workflow_sa" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: ServiceAccount
    metadata:
      name: workflow
      namespace: agents
  YAML
}

resource "kubectl_manifest" "workflow_role" {
  yaml_body = <<-YAML
    apiVersion: rbac.authorization.k8s.io/v1
    kind: Role
    metadata:
      name: workflow
      namespace: agents
    rules:
      - apiGroups: [""]
        resources: ["pods", "pods/log"]
        verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
      - apiGroups: [""]
        resources: ["configmaps"]
        verbs: ["get", "list", "watch"]
      - apiGroups: ["argoproj.io"]
        resources:
          - workflows
          - workflows/finalizers
          - workflowtasksets
          - workflowtasksets/finalizers
          - workflowtaskresults
          - workflowtemplates
        verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  YAML
}

resource "kubectl_manifest" "workflow_rolebinding" {
  depends_on = [kubectl_manifest.workflow_sa, kubectl_manifest.workflow_role]
  yaml_body  = <<-YAML
    apiVersion: rbac.authorization.k8s.io/v1
    kind: RoleBinding
    metadata:
      name: workflow
      namespace: agents
    subjects:
      - kind: ServiceAccount
        name: workflow
        namespace: agents
    roleRef:
      kind: Role
      name: workflow
      apiGroup: rbac.authorization.k8s.io
  YAML
}

# ---------------------------------------------------------------------
# ranch-api: Deployment + Service + Ingress
# ---------------------------------------------------------------------

resource "kubectl_manifest" "ranch_api_deployment" {
  depends_on = [
    kubectl_manifest.ghcr_pull_secret,
    kubectl_manifest.ranch_secrets,
    kubectl_manifest.ranch_external_db,
  ]
  yaml_body = templatefile("${path.module}/templates/ranch-api-deployment.yaml.tftpl", {
    image          = var.api_image
    cors_origin    = local.cors_origin
    public_api_url = "https://${local.api_host}"
  })
}

resource "kubectl_manifest" "ranch_api_service" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Service
    metadata:
      name: ranch-api
      namespace: platform
    spec:
      selector:
        app: ranch-api
      ports:
        - name: http
          port: 80
          targetPort: 3333
  YAML
}

resource "kubectl_manifest" "ranch_api_ingress" {
  yaml_body = templatefile("${path.module}/templates/ranch-api-ingress.yaml.tftpl", {
    host   = local.api_host
    issuer = var.letsencrypt_issuer
  })
}

# ---------------------------------------------------------------------
# ranch-admin: Deployment + Service + Ingress
# ---------------------------------------------------------------------

resource "kubectl_manifest" "ranch_admin_deployment" {
  depends_on = [kubectl_manifest.ghcr_pull_secret]
  yaml_body = templatefile("${path.module}/templates/ranch-admin-deployment.yaml.tftpl", {
    image   = var.admin_image
    api_url = "https://${local.api_host}"
  })
}

resource "kubectl_manifest" "ranch_admin_service" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Service
    metadata:
      name: ranch-admin
      namespace: platform
    spec:
      selector:
        app: ranch-admin
      ports:
        - name: http
          port: 80
          targetPort: 3002
  YAML
}

resource "kubectl_manifest" "ranch_admin_ingress" {
  yaml_body = templatefile("${path.module}/templates/ranch-admin-ingress.yaml.tftpl", {
    host   = local.admin_host
    issuer = var.letsencrypt_issuer
  })
}

# ---------------------------------------------------------------------
# ranch-app: Deployment + Service + Ingress
# ---------------------------------------------------------------------

resource "kubectl_manifest" "ranch_app_deployment" {
  depends_on       = [kubectl_manifest.ghcr_pull_secret]
  wait_for_rollout = false
  yaml_body = templatefile("${path.module}/templates/ranch-app-deployment.yaml.tftpl", {
    image   = var.app_image
    api_url = "https://${local.api_host}"
  })
}

resource "kubectl_manifest" "ranch_app_service" {
  yaml_body = <<-YAML
    apiVersion: v1
    kind: Service
    metadata:
      name: ranch-app
      namespace: platform
    spec:
      selector:
        app: ranch-app
      ports:
        - name: http
          port: 80
          targetPort: 3002
  YAML
}

resource "kubectl_manifest" "ranch_app_ingress" {
  yaml_body = templatefile("${path.module}/templates/ranch-app-ingress.yaml.tftpl", {
    host   = local.app_host
    issuer = var.letsencrypt_issuer
  })
}

output "app_url" {
  value = "https://${local.app_host}"
}

output "admin_url" {
  value = "https://${local.admin_host}"
}

output "api_url" {
  value = "https://${local.api_host}"
}
