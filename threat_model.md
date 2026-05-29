# Threat Model

## Project Overview

GoodRooms is a public room-booking application deployed on Replit with a React/Vite frontend (`artifacts/room-booking`) and an Express 5 API (`artifacts/api-server`) backed by PostgreSQL via Drizzle (`lib/db`). Users can browse rooms publicly, register guest accounts, sign in either as a guest or with Microsoft 365, create and manage bookings, and administrators can manage rooms, users, branding, settings, and Microsoft 365 synchronization.

This scan is scoped to production-reachable code. The deployment is public at `https://goodrooms.goodwillgoodskills.org` with `https://goodrooms.replit.app` as an additional URL. Per project assumptions, TLS is provided by the platform and `NODE_ENV` is `production` in production. `artifacts/mockup-sandbox` is treated as dev-only unless separately proven reachable.

## Assets

- **User identities and sessions** — bearer tokens signed with `SESSION_SECRET`, guest account records, Microsoft-linked tenant identities, and admin privilege state. Compromise enables impersonation and unauthorized booking/admin actions.
- **Booking data** — room reservations, titles, notes, attendees, recurrence rules, audit history, and Microsoft event IDs. This contains operationally sensitive meeting metadata and personal information.
- **Tenant directory and calendar data** — Microsoft Graph room mailbox information, room availability, room events, and people directory search results. Exposure leaks internal organizational structure and schedules.
- **Administrative configuration** — rooms, setup configurations, branding, notification contacts, and global settings. Tampering can disrupt booking workflows or enable further abuse.
- **Application secrets and integration credentials** — `SESSION_SECRET`, Microsoft Graph client credentials, object storage configuration, and database credentials.

## Trust Boundaries

- **Browser to API** — the frontend and any public client call `/api/*`. The client is untrusted; authn/authz must be enforced server-side.
- **Public to authenticated to admin API surfaces** — public room browsing is open, booking and availability APIs are authenticated, and `/admin/*` is privileged. These boundaries must be explicit and consistent.
- **Tenant member to approved guest boundary** — approved guest accounts currently reach many of the same authenticated booking flows as tenant users. Features backed by tenant-scoped Microsoft data must not assume that any authenticated caller is an internal employee.
- **API to PostgreSQL** — the API has broad read/write access to application data. Injection or broken authorization at the API layer directly affects stored data.
- **API to Microsoft Graph** — the server uses application credentials for room sync, directory search, event creation, and mail. Mis-scoped access can leak or modify tenant data.
- **Frontend Microsoft login to backend session issuance** — the browser obtains a Microsoft access token and exchanges it at `/auth/ms-validate` for an app session. The backend must validate that token against the intended tenant and enrollment policy, including the distinction between internal members and invited external guests when that matters.
- **API to object storage** — admin logo uploads are stored privately and later served back publicly through API routes.

## Scan Anchors

- **Production entry points:** `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/routes/*.ts`, `artifacts/room-booking/src/App.tsx`, `lib/api-spec/openapi.yaml`
- **Highest-risk areas:** `artifacts/api-server/src/routes/auth.ts`, `artifacts/api-server/src/middlewares/auth.ts`, `artifacts/api-server/src/routes/bookings.ts`, `artifacts/api-server/src/routes/rooms.ts`, `artifacts/api-server/src/routes/directory.ts`, `artifacts/api-server/src/routes/admin.ts`, `artifacts/api-server/src/lib/graph.ts`
- **Public surfaces:** `/auth/register`, `/auth/login`, `/auth/ms-validate`, `/rooms`, `/rooms/:id`, `/rooms/:id/stats`, `/setup-configs`, public branding/logo routes
- **Authenticated surfaces:** `/rooms/search`, `/rooms/availability`, `/rooms/:id/availability`, `/bookings*`, `/directory/search`, `/auth/me`
- **Admin surfaces:** `/admin/*`, including room sync, user management, contacts, branding, and settings
- **Usually dev-only / out of scope unless proven reachable:** `artifacts/mockup-sandbox/**`, local scripts, `.local/**`, `attached_assets/**`

## Threat Categories

### Spoofing

The application issues its own bearer tokens after guest login and Microsoft token validation. The system must ensure that only the legitimate owner of a guest identity can obtain a session and that Microsoft-based login only succeeds for identities from the intended tenant and approved identity class. Session tokens must not be forgeable and privilege changes must take effect promptly.

### Tampering

Authenticated users can create and modify bookings, while admins can alter rooms, branding, and settings. The API must reject client-controlled changes that exceed the caller's authority, preserve room/calendar integrity, and validate all booking and admin inputs before persisting or syncing them to Microsoft 365.

### Information Disclosure

Room availability, booking titles/notes, attendee lists, admin data, Microsoft directory results, and Graph-derived room events are sensitive. Public endpoints must not leak other users' meeting details, and authenticated endpoints must scope booking, attendee, availability, and directory data according to the caller's role and need to know. Guest identities should not be able to use app-level Graph privileges to enumerate tenant-only people or schedule metadata.

### Denial of Service

The public deployment exposes unauthenticated and authenticated endpoints that can trigger database work and Microsoft Graph calls. Authentication, search, and availability endpoints must resist trivial abuse, and Graph-facing operations should fail safely with bounded retries and timeouts so that one caller cannot tie up worker capacity or fill storage with failure records.

### Elevation of Privilege

Admin capabilities include user approval, role changes, room sync, branding, and settings. The API must enforce admin checks server-side on every privileged route, prevent session issuance for unapproved or out-of-policy users, and stop any path that lets a public or low-privilege user gain broader visibility into tenant calendars or directory data.