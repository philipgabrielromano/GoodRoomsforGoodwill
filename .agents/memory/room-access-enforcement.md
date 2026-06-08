---
name: Room access enforcement
description: Where per-room access restrictions (e.g. guestBookable) must be enforced across the API
---

Per-room access flags (e.g. `guestBookable`) are easy to under-enforce. A restriction is only complete when applied to ALL of these surfaces, not just the obvious list + create paths.

**Why:** Architect review repeatedly catches the same class of gap — restriction added to `GET /rooms` + `POST /bookings` but missed on by-id read endpoints (so IDs can be enumerated for data disclosure) and on series/recurrence write paths (so a booking can be moved/extended into a restricted room after the flag flips).

**How to apply:** When adding/changing a per-room access flag, audit and guard:
- Read paths: `GET /rooms`, `/rooms/search`, `GET /rooms/:id`, `GET /rooms/availability`, `GET /rooms/:id/availability`, `GET /rooms/:id/stats`. Public/optional-auth endpoints need an `optionalAuth` middleware so the caller's role is known for filtering.
- Write paths: `POST /bookings`, single `PATCH /bookings/:id` (room change), and `PATCH /bookings/:id/series` (extension/cadence *adds* new occurrences even though it forbids roomId changes — re-validate the series rooms there).
- "Guest" in this app = authenticated `!isTenantUser && !isAdmin`. Tenant (M365) users and admins bypass the restriction.
