---
name: Shape-driven booking capacity enforcement
description: Where capacity must be validated for room bookings, and the shape→room fallback rule.
---

Booking capacity is driven by the selected setup **shape** (per-shape `capacity` configured
in admin / `setupConfigs`), NOT the Microsoft-synced `room.capacity`. The synced room capacity
is only a fallback when the shape is unknown (`getShapeCapacity` returns null).

**Rule:** every write path that can set/raise `seatsNeeded` or change `setupConfig` must
validate effective seats against the effective shape capacity (fallback room capacity) before
insert/update. There are FOUR such paths in `bookings.ts`:
- `POST /bookings` (create)
- `PATCH /bookings/:id` (single update)
- `PATCH /bookings/:id/series` (series field update)
- series extension / cadence-add inserts (use `updates.x ?? booking.x`)

**Why:** a code review caught that the series PATCH + extension paths originally skipped the
check, letting a series edit exceed shape capacity. The single + create paths had it; the
series path did not.

**How to apply:** the series-level seats/setup are uniform, so one capacity check before
applying `updates` (and before any extension inserts, which reuse `updates.x ?? booking.x`)
covers both the field update and the new occurrences. Don't add a separate per-insert check.
