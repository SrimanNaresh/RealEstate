# PromoterDesk — Real Estate Promoter SaaS

Multi-tenant SaaS for plot/layout promoters: projects → layouts (plan upload + plot mapping) → plots,
sales CRM (enquiries, follow-ups, site visits), bookings, registrations, receipts/refunds/expenses,
broker commissions, documents, dashboard, reports, audit, and SaaS subscription administration.

Live: **https://realestate.thangaminfotech.com**

| Part | Stack |
|---|---|
| Frontend | React 18 + Vite 5, installable PWA (vite-plugin-pwa / Workbox), pdf.js for plan PDFs |
| Backend | Node 20+ / Express, `mssql`, JWT (15 min) + refresh cookie, zod validation |
| Database | Microsoft SQL Server (`T_RealEstate`) |
| Hosting | Ubuntu + nginx (TLS) + pm2, deployed by `deploy/deploy.py` (paramiko) |

## Layout

```
backend/          Express API (src/routes, services, middleware), migrate.js, seedDemo.js
  scripts/smoke.mjs   end-to-end API test (78 checks)
database/migrations   versioned SQL (applied once, tracked in schema_migrations)
frontend/         React PWA (src/pages, components, lib)
deploy/           deploy.py + deploy.config.json (gitignored; see deploy.config.example.json)
```

## Local development

**Everyday use:** double-click `start-app.cmd`. It runs the API and the website, opens the browser and restarts
either one if it stops. Closing its (minimised) window stops the app. First-time setup, or running them by hand:

```powershell
cd backend; npm install; copy .env.example .env   # then fill DB_* , JWT_SECRET, FILE_SECRET, SUPERADMIN_*
npm run migrate        # creates DB objects, permissions, plans and the platform super admin
npm run dev            # API on http://127.0.0.1:5210
```

```powershell
cd frontend; npm install; npm run dev                # http://localhost:5173 (proxies /api to :5210)
```

Optional demo data for a workspace you registered: `node src/seedDemo.js <email> <password>`
(creates a project, published layout with a mapped plan, plots, CRM, bookings and receipts).

API test: `node scripts/smoke.mjs` (creates throwaway tenants; run against dev).

> On this Windows machine Application Control blocks Rollup's native binary, so
> `frontend/package.json` overrides `rollup` with `@rollup/wasm-node`. Builds are identical.

## Key rules implemented

- **Tenancy** – every row carries `tenant_id`; users can belong to several workspaces (switcher in the top bar).
  Expired/cancelled/suspended workspaces become read-only (HTTP 402 on writes).
- **RBAC** – permissions are `module.action` (view/create/edit/approve/cancel/export/admin) per role, plus a
  data scope: *All*, *Assigned* (records of the linked employee) or *Own* (broker portal).
- **Plots** – Available → Under Follow-up → Hold (auto-expires) → Booked → Registered; booking locks rows
  (`UPDLOCK`) and unique indexes prevent double booking.
- **Money** – receipts are posted, never edited; corrections are reversals. Allocation cannot exceed a
  booking's balance. Refunds/expenses/cancellations use maker-checker approval (configurable in Settings).
- **Numbering** – `PREFIX/FY/0001` per tenant and financial year (prefixes in Settings → Rules & numbering).
- **Commissions** – rule priority: rate on booking → broker+project rule → broker rule → project rule →
  broker default; snapshotted at booking, approved, then paid (partial payments, reversals).
- **Files** – private storage, opened through short-lived signed URLs; checklist per entity type.
- **Exports** – every list and report supports `?format=xlsx|pdf`.
- **Audit** – every create/update/approval/cancel/reversal with before/after JSON, plus sign-in log.

## Deploy

```powershell
python deploy/deploy.py --check     # preflight only, changes nothing
python deploy/deploy.py             # build, upload, npm ci, migrate, pm2, nginx, verify
```

What it does on `156.67.104.242`:

- `/opt/projects/realestate/releases/<timestamp>` (last 3 kept), `current` symlink, `shared/.env` (chmod 600)
  and `shared/storage` (uploaded files, survives deploys). JWT/file secrets are generated on first deploy and kept.
- pm2 process **realestate-api** on `127.0.0.1:5210` (`pm2 logs realestate-api`).
- nginx site `/etc/nginx/sites-available/realestate.conf` — static PWA + `/api` proxy, wildcard
  `*.thangaminfotech.com` certificate. If `nginx -t` fails the previous file is restored and nginx is not reloaded.
- Touches nothing else on the shared server (other sites, pm2 apps, docker).

Rollback: `ln -sfn /opt/projects/realestate/releases/<older> /opt/projects/realestate/current && pm2 restart realestate-api`.

## First use

1. Sign in as the platform super admin (`SUPERADMIN_EMAIL` in `backend/.env`) → **SaaS admin** to manage
   plans, workspaces and trial length.
2. Promoters self-register at `/register` (free trial), then: Project → Layout → upload plan (image or PDF page)
   → map plots → publish → sell.
