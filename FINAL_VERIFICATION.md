# CognixAsset Verification Notes

## Current Implementation

- The app is local-only: Express server, Nunjucks templates, and SQLite.
- The generated database is `database.sqlite` in the project root.
- The UI templates are generated from the sibling design folder and then wired to live local data.
- Login is intentionally simple for local use: enter a seeded username, no password required.

## Seeded Data

The current local database contains:

- 39 users
- 39 employees
- 163 active assets
- 35 transfers
- 33 maintenance tickets
- 30 requests
- 120 notifications
- 1,051 asset history records
- 2 archived assets

Seeded login examples:

- `admin`
- `admin1`
- `admin2`
- `admin3`
- `user1` through `user35`

## Local Verification Checklist

Run:

```bash
npm run dev
```

Then verify:

- `http://localhost:3000/login` renders the designed login screen with username-only access.
- Logging in as `admin` redirects to `/dashboard`.
- `/api/health` returns `status: "ok"` and database counts.
- `/dashboard`, `/inventory`, `/employees`, `/maintenance`, `/requests`, `/transfers`, `/notifications`, and `/reports` render from the local SQLite data.

## No Cloud Services

The current app does not require Supabase, Firebase, MongoDB Atlas, hosted auth, or any paid external service to run locally.
