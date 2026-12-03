# Meditory — Production Cloud Deployment Guide

This guide covers deploying **`kannsaaa/Meditory`** to production using:
- **Backend API & Database:** AWS CDK (`apps/api/lib/meditory-stack.ts`) with Amazon API Gateway HTTP API v2, AWS Lambda (protected by a JWT/Cookie Lambda Authorizer), and 5 DynamoDB tables with Point-in-Time Recovery (PITR) enabled — *or* containerized API hosting via `apps/api/Dockerfile` on Google Cloud Run.
- **Dispensary Web App (`apps/web`):** Vercel (recommended) or Google Cloud Run via `apps/web/Dockerfile`.
- **District Health Authority Admin Portal (`apps/admin`):** Google Cloud Run via `apps/admin/Dockerfile`.

> [!IMPORTANT]
> Never modify or commit `.env` or `.env.production`. Use `.env.production.example` as your reference template and inject secrets through AWS CDK environment parameters, Vercel Environment Variables, or Google Cloud Secret Manager / Cloud Run env vars.

---

## 1. Prerequisites & Secrets Preparation

Ensure you have:
- **Node.js 20+** and **pnpm 9+**
- **AWS CLI** configured (`aws configure`) with permissions for CloudFormation, Lambda, API Gateway v2, DynamoDB, IAM, and CloudWatch
- **Google Cloud CLI (`gcloud`)** & **Docker** (for Cloud Run deployments)
- **Vercel CLI (`vercel`)** or GitHub integration (for `apps/web` deployment)

Generate a cryptographically random 64-character hex `JWT_SECRET`:

```bash
openssl rand -hex 32
```

Prepare your production values matching `.env.production.example`:

| Variable | Target Services | Purpose |
|---|---|---|
| `NODE_ENV=production` | `api`, `web`, `admin` | Enables `Secure` + `SameSite=Strict` cookies, strict `JWT_SECRET` enforcement, and disables localhost fallbacks. |
| `JWT_SECRET` | `api` (CDK Lambdas / Cloud Run) | 64-char hex signing secret for worker and admin JWT sessions (startup fails in production if omitted or left at dev defaults). |
| `APP_URL` | `api`, `admin` | Public HTTPS URL of `apps/web` (e.g., `https://meditory.vercel.app`), used for CORS, approval emails, and admin links. |
| `BACKEND_API_URL` | `admin` | Deployed HTTPS API base URL (AWS API Gateway output `MeditoryApiEndpointUrl` or Cloud Run API URL). |
| `NEXT_PUBLIC_API_URL` | `web` (build + runtime) | Public API endpoint exposed to browser clients. |
| `API_ENDPOINT` | `web` (`next.config.mjs`) | Server-side `/api/*` rewrite destination for Next.js. |
| `NEXT_PUBLIC_ADMIN_URL` | `web` (build + runtime) | Public HTTPS URL of `apps/admin` (e.g., `https://meditory-admin-...a.run.app`). |
| `AWS_REGION` | `api` | Target AWS region (default `ap-south-1`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | `api` | Production SMTP relay credentials (e.g., Amazon SES or Resend) for clinic registration/approval emails. |

---

## 2. Deploy Backend (`apps/api`) & DynamoDB via AWS CDK

### 2.1 Bootstrap & Synthesize the CDK Stack

From the repository root, install dependencies and verify CloudFormation synthesis:

```bash
pnpm install --frozen-lockfile
```

Export your production CDK environment variables before synthesizing/deploying so the Lambda functions receive them:

```bash
export NODE_ENV=production
export AWS_REGION=ap-south-1
export JWT_SECRET="<your-64-char-hex-secret>"
export APP_URL="https://app.meditory.example.com"
export SMTP_HOST="smtp.mailprovider.example.com"
export SMTP_PORT=587
export SMTP_USER="<smtp-username>"
export SMTP_PASS="<smtp-password>"
```

On PowerShell:

```powershell
$env:NODE_ENV="production"
$env:AWS_REGION="ap-south-1"
$env:JWT_SECRET="<your-64-char-hex-secret>"
$env:APP_URL="https://app.meditory.example.com"
$env:SMTP_HOST="smtp.mailprovider.example.com"
$env:SMTP_PORT="587"
$env:SMTP_USER="<smtp-username>"
$env:SMTP_PASS="<smtp-password>"
```

Bootstrap CDK (first-time per AWS account/region) and synthesize:

```bash
pnpm --filter api exec cdk bootstrap
pnpm --filter api exec cdk synth
```

### 2.2 Deploy Infrastructure

```bash
pnpm --filter api exec cdk deploy --require-approval never
```

Note the CloudFormation output **`MeditoryApiEndpointUrl`** (e.g., `https://xxxxxxxxxx.execute-api.ap-south-1.amazonaws.com`). Remove any trailing slash when assigning it to `BACKEND_API_URL`, `API_ENDPOINT`, and `NEXT_PUBLIC_API_URL`.

Verify public health check after deploy:

```bash
curl https://<api-id>.execute-api.ap-south-1.amazonaws.com/health
```

### 2.3 Seed Production Facilities, Formulary & Admin Account

> [!WARNING]
> Outside AWS Lambda, `apps/api/src/shared/ddb.ts` targets local Docker DynamoDB unless `USE_AWS=true` is set. Always pass `USE_AWS=true` and confirm `DYNAMODB_ENDPOINT` is unset when seeding AWS Cloud tables.

Run the seed script once against your AWS account to initialize `DHA-RAIGAD-HQ` (`admin@meditory.gov.in`), baseline clinics, starter formularies, and SHA-256 genesis logs:

```bash
USE_AWS=true AWS_REGION=ap-south-1 DYNAMODB_ENDPOINT="" pnpm seed
```

On PowerShell:

```powershell
$env:USE_AWS="true"; $env:AWS_REGION="ap-south-1"; Remove-Item Env:DYNAMODB_ENDPOINT -ErrorAction SilentlyContinue; pnpm seed
```

> [!CAUTION]
> Immediately sign in as `admin@meditory.gov.in` (`DHA-RAIGAD-HQ`) after seeding or update worker/admin password hashes in `Meditory_Workers` so default demo passwords are never left active in production.

### Optional: Deploy `apps/api` Container to Google Cloud Run

If you prefer hosting the API container on Cloud Run (connecting to AWS DynamoDB via IAM credentials or an external endpoint):

```bash
gcloud builds submit --tag gcr.io/<GCP_PROJECT_ID>/meditory-api \
  --file apps/api/Dockerfile .

gcloud run deploy meditory-api \
  --image gcr.io/<GCP_PROJECT_ID>/meditory-api \
  --platform managed \
  --region asia-south1 \
  --port 3001 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,USE_AWS=true,AWS_REGION=ap-south-1,APP_URL=https://app.meditory.example.com,SMTP_HOST=...,SMTP_PORT=587" \
  --set-secrets "JWT_SECRET=MEDITORY_JWT_SECRET:latest,SMTP_USER=MEDITORY_SMTP_USER:latest,SMTP_PASS=MEDITORY_SMTP_PASS:latest"
```

---

## 3. Deploy District Admin Portal (`apps/admin`) to Google Cloud Run

Build and deploy the standalone governance server (listens on port `3005`):

```bash
gcloud builds submit --tag gcr.io/<GCP_PROJECT_ID>/meditory-admin \
  -f apps/admin/Dockerfile .

gcloud run deploy meditory-admin \
  --image gcr.io/<GCP_PROJECT_ID>/meditory-admin \
  --platform managed \
  --region asia-south1 \
  --port 3005 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,APP_URL=https://app.meditory.example.com,BACKEND_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com"
```

Copy the resulting Cloud Run service URL (e.g., `https://meditory-admin-xxxxx-el.a.run.app`) as `NEXT_PUBLIC_ADMIN_URL` for `apps/web`.

Verify Admin health endpoint:

```bash
curl https://<meditory-admin-url>/health
```

---

## 4. Deploy Dispensary Web App (`apps/web`)

### Option A: Deploy to Vercel (Recommended)

1. Import **`kannsaaa/Meditory`** into Vercel.
2. Configure **Root Directory** as `apps/web` (with **Include source files outside of the Root Directory** enabled so `@meditory/shared` resolves cleanly).
3. Configure **Build & Development Settings**:
   - **Install Command:** `cd ../.. && pnpm install --frozen-lockfile`
   - **Build Command:** `cd ../.. && pnpm --filter web build`
4. Add the following **Environment Variables** in Vercel Project Settings (Production):
   - `NODE_ENV=production`
   - `NEXT_PUBLIC_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com`
   - `API_ENDPOINT=https://<api-id>.execute-api.ap-south-1.amazonaws.com`
   - `NEXT_PUBLIC_ADMIN_URL=https://<meditory-admin-url>`
5. Trigger deployment (`vercel --prod`), then copy the final Vercel domain (`https://meditory.vercel.app`) back into **`APP_URL`** on your AWS CDK stack (`cdk deploy`) and Cloud Run `meditory-admin` service.

### Option B: Deploy `apps/web` Container to Google Cloud Run

Because `NEXT_PUBLIC_*` values are embedded at Next.js build time, pass them as Docker build arguments:

```bash
docker build -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com \
  --build-arg NEXT_PUBLIC_ADMIN_URL=https://<meditory-admin-url> \
  --build-arg API_ENDPOINT=https://<api-id>.execute-api.ap-south-1.amazonaws.com \
  -t gcr.io/<GCP_PROJECT_ID>/meditory-web .

docker push gcr.io/<GCP_PROJECT_ID>/meditory-web

gcloud run deploy meditory-web \
  --image gcr.io/<GCP_PROJECT_ID>/meditory-web \
  --platform managed \
  --region asia-south1 \
  --port 3000 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,API_ENDPOINT=https://<api-id>.execute-api.ap-south-1.amazonaws.com,NEXT_PUBLIC_API_URL=https://<api-id>.execute-api.ap-south-1.amazonaws.com,NEXT_PUBLIC_ADMIN_URL=https://<meditory-admin-url>"
```

---

## 5. Post-Deployment Verification Checklist

1. **API Health & Auth Isolation:** Confirm `GET /health` returns HTTP `200`, while unauthenticated `GET /clinic/inventory` returns HTTP `401` from the API Gateway Lambda Authorizer.
2. **HTTPS Cookie Security:** Verify `POST /auth/login` returns `Set-Cookie` containing `HttpOnly; Secure; SameSite=Strict`.
3. **CORS Origin Alignment:** Confirm `APP_URL` matches the deployed `apps/web` origin in `apps/api` and `apps/admin`.
4. **Admin Governance Flow:** Submit a test clinic registration at `/register`, approve it in `apps/admin`, verify SMTP delivery logs, and confirm starter formulary provisioning.
5. **Cold-Chain & Offline Sync:** Log an initial per-shift ILR temperature reading in `/rapid-desk?view=cold-storage`, and verify offline queueing recovers cleanly on reconnect.
