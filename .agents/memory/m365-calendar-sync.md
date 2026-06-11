---
name: M365 calendar sync conventions
description: Non-obvious rules for reading Microsoft Graph calendarView times and importing Outlook events without duplicates.
---

# Microsoft Graph calendarView datetimes
Graph `calendarView` returns datetimes in **UTC by default** (no `Prefer: outlook.timezone` header is set anywhere in this codebase), as bare strings like `2024-01-15T10:00:00.0000000` with `timeZone: "UTC"`. The whole app treats these as UTC by appending `Z` when no timezone designator is present.

**How to apply:** Stay consistent with the existing `endsWith("Z") ? s : s+"Z"` convention used in `rooms.ts`, `bookings.ts`, and the importer. When hardening, only append `Z` if the string has no trailing `Z` AND no numeric offset (`+/-HH:MM`) — never blindly append. Do NOT introduce per-event `start.timeZone` parsing for just one call site; it would diverge from the rest of the app.

# Importing Outlook-created events (two-way booking sync)
App-created bookings start with `m365EventId=null` and get it populated later by the Graph retry worker. The importer must therefore match an incoming Graph event to an existing app row by **event id OR exact start/end time key** to avoid re-importing the app's own event as a duplicate during that race.

**Why:** Without the time-key fallback, an app booking that hasn't synced its event id yet looks like a brand-new external event and gets imported twice.

**How to apply:** Only ever create/update/cancel rows with `source='m365'`; never mutate `source='app'`. The deletion-mirror pass (cancel imported rows whose event vanished from the window) must skip rows already reconciled in the event loop, or it double-counts/cancels a row that was just cancelled. Track handled booking ids in a Set.

# Imported rows: blank app-only fields, don't inherit defaults
The bookings table defaults `setupConfig` to `"boardroom"` (and equipment to a list); these are app-booking concepts Outlook events know nothing about. The importer must insert `source='m365'` rows with `setupConfig=""` (clearly blank) and leave `equipment` null, so the admin view shows "No setup specified" rather than a misleading boardroom/equipment claim.

# Importer owns booking_attendees for m365 rows
Attendees come from the Graph event's `attendees` (add `attendees` to the calendarView `$select`). Skip `type==='resource'` (that's the room/equipment mailbox) and exclude the organizer + room mailbox (organizer is stored as bookedBy). The importer reconciles attendees on both insert and update (replace-on-change via a sorted `email:type` signature) so Outlook guest edits flow through over time.
