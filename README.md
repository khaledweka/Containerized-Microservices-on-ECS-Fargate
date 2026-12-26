# Containerized Microservices on ECS Fargate

[![CI](https://github.com/khaledweka/Containerized-Microservices-on-ECS-Fargate/actions/workflows/ci.yml/badge.svg)](https://github.com/khaledweka/Containerized-Microservices-on-ECS-Fargate/actions/workflows/ci.yml)

A monolith-style Node.js application split into three services (**Auth**, **Orders**, **Notifications**) running on Amazon ECS Fargate. Services find each other through AWS Cloud Map, traffic enters through an Application Load Balancer with path-based routing, secrets are injected from Secrets Manager at task start, and every release is a CodeDeploy blue/green deployment with automatic rollback.

![Architecture](docs/architecture/architecture.png)

> Editable source: [docs/architecture/architecture.drawio](docs/architecture/architecture.drawio) (open at [app.diagrams.net](https://app.diagrams.net)). Re-export as PNG to `docs/architecture/architecture.png` after editing the source.

## Contents

- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Services](#services)
- [Run locally](#run-locally)
- [Deploy to AWS](#deploy-to-aws)
- [CI/CD and blue/green deployments](#cicd-and-bluegreen-deployments)
- [Security](#security)
- [Observability](#observability)
- [Learning outcomes mapping](#learning-outcomes-mapping)
- [Cost and teardown](#cost-and-teardown)
- [Status and limitations](#status-and-limitations)

## Architecture

```mermaid
flowchart LR
  client([Client]) -->|HTTPS with certificateArn, else HTTP| alb[ALB<br/>prod :443 or :80 · test :8080]
  alb -->|/api/auth/*| auth
  alb -->|/api/orders/*| orders
  alb -->|/api/notifications/*| notif

  subgraph ECS["ECS Fargate · private subnets · Cloud Map svc.local"]
    auth[auth]
    orders[orders]
    notif[notifications]
  end

  orders -->|validate session| auth
  orders -->|order.created| notif
  notif -->|validate session| auth

  auth --> redis[(ElastiCache Redis<br/>sessions · feeds)]
  notif --> redis
  auth --> aurora[(Aurora Serverless v2<br/>auth · orders schemas)]
  orders --> aurora

  sm[[Secrets Manager]] -.->|injected at task start| ECS
  ECS -.->|OTLP via ADOT| xray[[AWS X-Ray]]

  gh([GitHub]) -->|push| cp[CodePipeline]
  cp --> cb[CodeBuild<br/>lint · test · build · Trivy]
  cb --> ecr[(ECR)]
  cp --> cd[CodeDeploy<br/>ECS blue/green]
  cd -->|shift traffic| alb
```

### Component summary

| Component                             | Purpose                                                | Why it is designed this way                                                                |
| ------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| ALB                                   | Single public entry point; path routing per service    | Keeps service URLs stable; blue and green target groups let CodeDeploy shift traffic       |
| ECS Fargate                           | Runs the containers, no servers to patch               | Stateless tasks, so any task serves any request                                            |
| Cloud Map `svc.local`                 | Service-to-service DNS (`auth.svc.local`)              | Services never hard-code IPs; tasks register and deregister automatically                  |
| Aurora Serverless v2                  | PostgreSQL, one schema and one role per service        | Scales to near zero; least privilege per service                                           |
| ElastiCache Redis                     | Sessions (Auth) and notification feeds (Notifications) | Shared store is what makes stateless tasks possible                                        |
| Secrets Manager                       | DB passwords, Redis AUTH token, session secret         | Injected through the ECS `secrets` block; never in the image, template or task environment |
| ECR                                   | Private images, scan on push, immutable tags           | Every deployed artifact is scanned and cannot be silently overwritten                      |
| CodePipeline + CodeBuild + CodeDeploy | Source → build → canary deploy                         | One pipeline per service, so a change to Orders never redeploys Auth                       |
| X-Ray (via ADOT)                      | Distributed tracing and service map                    | Shows the request path across services and into Postgres and Redis                         |

### Request flow

1. Client calls `/api/orders` on the ALB. The ALB forwards to the Orders target group.
2. Orders forwards the browser's session cookie to `auth.svc.local/internal/validate`. Auth resolves the session in Redis and returns the user.
3. Orders writes the order to Aurora (`orders` schema) and calls `notifications.svc.local/internal/notify`. This call is best-effort: a notification outage does not fail the order.
4. Notifications appends the event to the user's Redis feed. The feed is exposed at `/api/notifications` (ALB route).

### Deploy flow

1. A push to `master` that touches `services/<name>/**`, `services/common/**` or the build contract triggers only that service's pipeline.
2. CodeBuild runs lint and tests, builds the image from `services/Dockerfile`, scans it with Trivy (fails on fixable HIGH/CRITICAL), pushes it tagged with the commit SHA, and emits `taskdef.json` and `appspec.yaml`.
3. CodeDeploy starts a green task set and exposes it on the test listener (`:8080`) for validation. It then shifts 10% of production traffic to green, waits 5 minutes, and shifts the remaining 100%. If health checks fail, the deployment fails and traffic stays on or returns to blue.

## Repository layout

```text
services/
  common/           shared: config validation, logger, errors, health, Redis sessions, auth client, OTel
  auth/             register, login, logout, /me, internal session validation, migrations
  orders/           CRUD on orders, calls auth and notifications
  notifications/    internal notify endpoint, Redis-backed feed
  Dockerfile        one parameterized image for all three services (build-arg SERVICE)
infra/              AWS CDK (TypeScript)
  bin/app.ts        wires the stacks together
  lib/config.ts     names, ports and tunables used across stacks
  lib/stacks/       network, data, platform, db-bootstrap, services, pipeline
  lib/constructs/   MicroService (one ECS service, blue/green), ServicePipeline (one pipeline)
  test/             CDK assertions for security properties
buildspec/          CodeBuild build contract shared by all services
deploy/appspec.yaml CodeDeploy AppSpec template
scripts/            local demo, bootstrap and migration scripts, taskdef generator
.github/workflows/  CI: quality gates, image build and scan, end-to-end demo
docs/architecture/  draw.io source and exported diagram
docker-compose.yml  local stack: three services, Postgres, Redis
```

## Services

| Service       | Endpoints                                                                                                                         | Storage                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| auth          | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`; internal `GET /internal/validate` | Aurora `auth` schema; sessions in Redis |
| orders        | `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`                                                                      | Aurora `orders` schema                  |
| notifications | `GET /api/notifications`; internal `POST /internal/notify`                                                                        | Redis list per user (capped)            |

Every service exposes `GET /health/live` (process up, used by the container healthcheck) and `GET /health/ready` (dependencies reachable, used by the ALB target group).

Configuration is validated at boot with `zod`. A missing or malformed variable stops the task with a message that names the variable, so a bad deploy fails in CodeDeploy's health checks rather than in production traffic.

## Run locally

Prerequisites: Docker and bash (Git Bash on Windows). One command builds the images, starts the stack and checks the whole flow, from registration to the notification and a session that survives an auth restart:

```bash
bash scripts/demo-local.sh
```

To see the distributed trace, start Jaeger first. It stands in for X-Ray locally; open <http://localhost:16686> and pick the `orders` service:

```bash
docker compose --profile tracing up -d jaeger
```

Stop everything with `docker compose --profile migrate --profile tracing down`.

### Step by step

Prerequisites: Docker, Node.js 22.

```bash
npm install
docker compose --profile migrate up migrate-auth migrate-orders   # one-off schema migrations
docker compose up -d postgres redis auth orders notifications

# Register, then create and read an order (cookie jar keeps the session)
curl -c jar -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"correct horse"}' localhost:3001/api/auth/register
curl -b jar -H 'content-type: application/json' \
  -d '{"item":"keyboard","quantity":2}' localhost:3002/api/orders
curl -b jar localhost:3003/api/notifications
```

Note that local routing goes straight to each service's port, as there is no ALB locally. In AWS the same paths are served through the ALB.

Quality gates (GitHub Actions runs these on every push, plus image builds, Trivy scans, `cdk synth` and the end-to-end demo; see `.github/workflows/ci.yml`):

```bash
npm run lint
npm run format
npm run build
npm test
```

## Deploy to AWS

Prerequisites: an AWS account, AWS CLI v2 with credentials, Node.js 22, Docker, and a GitHub repository for this code. Run every command from `infra/`, in one shell:

```bash
npm ci && cd infra
export AWS_REGION=us-east-1
```

Optional settings, passed to **every** `cdk` command as `-c key=value`:

| Context key        | Effect                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `certificateArn`   | ACM certificate in the same region. The ALB serves HTTPS on 443, redirects 80, and session cookies are `Secure`. Needs a domain pointed at the ALB. |
| `testListenerCidr` | CIDR allowed to reach the green test listener on `:8080`, for example `203.0.113.7/32`. Without it the listener is closed to the internet.          |

Without `certificateArn` the ALB serves plain HTTP and cookies are not `Secure`. Use that for a short demo only.

1. **Bootstrap infrastructure.** Networking, data, platform and the one-off database task:

   ```bash
   npx cdk bootstrap
   npx cdk deploy microservices-network microservices-data microservices-platform microservices-db-bootstrap
   ```

2. **Create database roles and schemas.** Aurora is not reachable from outside the VPC, so this starts an ECS task and waits for it:

   ```bash
   bash ../scripts/bootstrap-db.sh
   ```

3. **Push bootstrap images** so the ECS services can start:

   ```bash
   bash ../scripts/bootstrap-images.sh
   ```

4. **Deploy the services**, then run the migrations as ECS tasks:

   ```bash
   npx cdk deploy microservices-services
   bash ../scripts/migrate.sh
   ```

5. **Smoke test** through the ALB DNS name (output `AlbDnsName` of `microservices-platform`). With `certificateArn`, use `https://` and your domain:

   ```bash
   ALB=http://<alb-dns>
   curl -i $ALB/api/auth/me            # 401
   curl -i $ALB/internal/validate      # 404, internal routes are not public
   curl -c jar -H 'content-type: application/json' \
     -d '{"email":"ada@example.com","password":"correct horse"}' $ALB/api/auth/register
   curl -b jar -H 'content-type: application/json' \
     -d '{"item":"keyboard","quantity":2}' $ALB/api/orders
   curl -b jar $ALB/api/notifications
   ```

6. **Connect GitHub and deploy the pipelines.** In the console, create a CodeConnections connection to GitHub and authorize it (it starts as `PENDING`). The pipeline stack exists only when `connectionArn` is set:

   ```bash
   npx cdk deploy microservices-pipeline \
     -c connectionArn=<connection-arn> -c githubOwner=<owner> -c githubRepo=<repo>
   ```

## CI/CD and blue/green deployments

- **Trigger:** a commit to `master` that changes a service's own files, the shared `common` package, the Dockerfile or the buildspec.
- **Gates before a deploy:** lint, unit tests, `docker build`, Trivy scan. Any failure stops the pipeline before CodeDeploy runs.
- **Traffic shift:** `CANARY_10PERCENT_5MINUTES`. Green is validated on the test listener, then 10% of production traffic moves to it for five minutes before the rest shifts. Blue stays for five minutes after the shift so a manual rollback is fast.
- **Automatic rollback:** on failed deployment, CodeDeploy restores blue.

To exercise a rollback: push a change where `/health/ready` returns 503 (for example, point `REDIS_HOST` at a bad host). The green tasks fail their health checks, the deployment fails, and traffic stays on blue.

## Security

| Concern             | How it is handled                                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credentials in code | None. Secrets are read at task start via the ECS `secrets` block, and the template contains only references. A test asserts that no secret-named variable appears in plain `environment`.      |
| Least privilege     | Per-service DB roles. The task role is limited to X-Ray write permissions. The execution role reads only the secrets each task needs.                                                          |
| Network             | Tasks and data sit in private or isolated subnets. Only the ALB has a public security group. Each store accepts connections only from the services that use it (see `services-stack.ts`).      |
| Encryption          | Aurora storage is encrypted. Redis uses TLS in transit and encryption at rest with an AUTH token. Images are scanned on push and before deploy.                                                |
| Session handling    | Redis-backed sessions with `httpOnly` and `sameSite=lax` cookies, `secure` whenever the ALB serves HTTPS. The session ID rotates on login. Login errors do not reveal whether an email exists. |
| Input handling      | Request bodies are validated with `zod`, bodies are capped at 16 KB, `helmet` sets security headers, and errors never include stack traces.                                                    |

## Observability

Each task runs an ADOT collector sidecar. The app sends OTLP spans to `localhost:4318`, and the collector forwards them to X-Ray. The X-Ray service map shows the auth ↔ orders ↔ notifications call graph, with Postgres and Redis as downstream nodes.

Logs are JSON (`pino`), one line per request, with a request ID propagated in `X-Request-Id`. They go to CloudWatch Logs with one-month retention.

## Learning outcomes mapping

| Outcome                                                               | Where it is demonstrated                                                                                                                                                                       |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build and push Docker images to ECR, configure task definitions       | `services/Dockerfile` (multi-stage, non-root, healthcheck); `infra/lib/constructs/microservice.ts` (task definition, ECR image reference); `buildspec/buildspec.yml` (build, scan, push)       |
| Design ECS Fargate services with correct IAM task and execution roles | `microservice.ts` (task role limited to X-Ray; execution role grants come from the `secrets` block)                                                                                            |
| Service-to-service communication via Cloud Map DNS                    | `platform-stack.ts` (`PrivateDnsNamespace` `svc.local`); `microservice.ts` (`cloudMapOptions`); `services/orders/src/services/orders.service.ts` (`auth.svc.local`, `notifications.svc.local`) |
| ALB path-based routing for multiple services                          | `platform-stack.ts` (prod and test listeners); `microservice.ts` (listener rules per path pattern); `config.ts` (`SERVICES` table)                                                             |
| Blue/green deployments with CodeDeploy and ECS                        | `infra/lib/constructs/service-pipeline.ts` (`EcsDeploymentGroup`, `CodeDeployEcsDeployAction`); `deploy/appspec.yaml`                                                                          |
| Secrets without hardcoded credentials                                 | `data-stack.ts` (generated secrets); `services-stack.ts` (`ecs.Secret.fromSecretsManager`); `infra/test/security.test.ts`                                                                      |
| ElastiCache for shared sessions across stateless containers           | `services/common/src/session.ts` (`connect-redis` store); `data-stack.ts` (replication group)                                                                                                  |
| X-Ray distributed tracing                                             | `services/common/src/tracing.ts` (OpenTelemetry SDK); `microservice.ts` (ADOT sidecar)                                                                                                         |

## Cost and teardown

The main costs are hourly: one NAT gateway, the ALB, Aurora (minimum 0.5 ACU), two Redis nodes, and Fargate tasks (two per service at baseline, up to six per service under autoscaling). Remove everything when you finish:

```bash
cd infra && npx cdk destroy --all \
  -c connectionArn=<connection-arn> -c githubOwner=<owner> -c githubRepo=<repo>
```

Pass the same context as the deploy. Without `connectionArn`, CDK does not see the pipeline stack and leaves it behind.

Destroy the stacks first, then delete the Secrets Manager secrets (`microservices/*`) and any ECR images that were not emptied automatically.

## Status and limitations

This repository is a complete implementation, but it is not yet verified against a live AWS account. GitHub Actions verifies the following on every push:

- TypeScript builds and type-checks for all packages, and ESLint and Prettier pass.
- Unit tests pass for config validation, retries (including no retry on POST), auth logic, order logic and the notification feed.
- All three Docker images build from `services/Dockerfile` and pass a Trivy scan with no fixable HIGH or CRITICAL CVEs. `docker compose` runs them against Postgres and Redis: register, create an order, read the notification feed, reject bad input, and keep a session across an auth container restart.
- `cdk synth` succeeds for every stack except the pipeline, which needs a GitHub connection ARN and was synthesized locally with placeholder values. CDK assertion tests confirm ECR scanning and immutability, secrets injected via the `secrets` block, Redis encryption, Aurora encryption, and a single public security group.

Not yet done:

- **Live deployment.** Commands in the deploy section are written but have not been run end to end. The first real deploy should be followed by the blue/green and rollback checks above.
- **cdk-nag.** The plan included `cdk-nag` (AwsSolutions). It is not wired up yet, so the suppressions with written justifications still need to be added.
- **Deployment screenshots.** None yet; capture the pipeline, blue/green shift, rollback and X-Ray service map after a real deployment.

## License

MIT. See [LICENSE](LICENSE).
