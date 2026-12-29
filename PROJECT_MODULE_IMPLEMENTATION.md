# Project module implementation notes

## Scope updated
The Project Create/Edit workflow now uses the six existing tabs:
1. Project
2. Location
3. Revenue details (Tamil Nadu revenue-record fields, not project income)
4. Approvals
5. Registration
6. Preview

## Frontend changes
- Improved labels, hints, placeholders and field ordering in `frontend/src/pages/Projects.jsx`.
- Added Google Maps URL input.
- Made project type, site location, revenue-village/survey information, approval status and RERA applicability explicit in the form.
- Added approval status, land-conversion status and RERA applicability/registration status fields.
- Added parent land deed, registered extent/consideration, EC period/status and title-verification fields.
- Replaced the land-only Preview tab with a full read-only summary of all five data tabs, while retaining the land drawing.
- Added the new fields to the Project Detail overview.
- Added conditional required-field validation for approval, conversion, RERA and EC details.
- `frontend/src/components/Form.jsx` now applies the `max` attribute to number inputs (used by registration year).

## Backend and database changes
- Extended the existing Express project schema and parameter mapping in `backend/src/routes/projects.js`.
- Added SQL Server migration `database/migrations/012_project_registration_approval_fields.sql`.
- New columns are nullable to preserve existing project records. Status values are constrained in SQL Server and validated by the API.

## Apply the database migration
From the backend folder, after configuring the database connection in your local environment:

```powershell
cd backend
npm run migrate
```

The migration runner applies unapplied SQL migration files in order. Back up the database before applying migrations in a production environment.

## Run the application
Use the project's existing backend and frontend start scripts. The source archive's backend is Node.js/Express with the `mssql` driver, not ASP.NET Core Web API. The frontend is React 18 + Vite.

## Validation performed
- Backend route passed `node --check`.
- Changed JSX files passed Babel parser syntax validation.
- A full Vite production build was not run in this environment because npm dependencies were not available in the offline package cache.
- Database migration was not executed against the user's SQL Server instance.

## Security note
The uploaded archive contained a backend `.env` file. This delivery excludes `.env` files and `.git` history. If the uploaded environment file contained real passwords, tokens, connection strings or other credentials, rotate those credentials and keep the replacement `.env` local and unshared.
