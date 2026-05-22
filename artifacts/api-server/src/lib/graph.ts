import { ClientSecretCredential } from "@azure/identity";
import { logger } from "./logger";

const tenantId = process.env.MS_TENANT_ID;
const clientId = process.env.MS_CLIENT_ID;
const clientSecret = process.env.MS_CLIENT_SECRET;
const senderEmail = process.env.MS_SENDER_EMAIL;

let credential: ClientSecretCredential | null = null;

export function isGraphConfigured(): boolean {
  return !!(tenantId && clientId && clientSecret);
}

function isConfigured(): boolean {
  return isGraphConfigured();
}

function getCredential(): ClientSecretCredential {
  if (!credential) {
    if (!tenantId || !clientId || !clientSecret) {
      throw new Error("Microsoft 365 credentials not configured. Set MS_TENANT_ID, MS_CLIENT_ID, and MS_CLIENT_SECRET.");
    }
    credential = new ClientSecretCredential(tenantId, clientId, clientSecret);
  }
  return credential;
}

export async function getToken(): Promise<string> {
  const cred = getCredential();
  const tokenResponse = await cred.getToken("https://graph.microsoft.com/.default");
  return tokenResponse.token;
}

async function graphRequest<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const token = await getToken();
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Graph API ${method} ${path} failed: ${response.status} ${text}`);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export interface GraphEvent {
  id: string;
  subject: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
}

export interface GraphCalendarView {
  value: GraphEvent[];
}

export interface GraphPlace {
  id: string;
  displayName: string;
  emailAddress: string;
  capacity?: number;
}

/**
 * Verify that an email address corresponds to a real room in Microsoft Places.
 * Returns the place details on success, or null if not found / not configured.
 */
export async function verifyRoomMailbox(
  mailboxAddress: string,
): Promise<GraphPlace | null> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — cannot verify mailbox");
    return null;
  }

  try {
    const place = await graphRequest<GraphPlace>(
      "GET",
      `/places/${encodeURIComponent(mailboxAddress)}`,
    );
    return place;
  } catch (err) {
    logger.warn({ err, mailboxAddress }, "Room mailbox not found in Microsoft Places");
    return null;
  }
}

export interface GraphPlacesPage {
  value: GraphPlace[];
  "@odata.nextLink"?: string;
}

/**
 * List all room mailboxes ("places of type room") in the tenant.
 * Pages through results automatically. Returns empty array if not configured.
 */
export async function listTenantRooms(): Promise<GraphPlace[]> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — cannot list tenant rooms");
    return [];
  }

  const all: GraphPlace[] = [];
  let nextPath: string | null = `/places/microsoft.graph.room?$top=100`;
  const seenAddresses = new Set<string>();
  const seenNextLinks = new Set<string>();
  const MAX_PAGES = 100;
  const MAX_ROOMS = 5000;

  for (let page = 0; page < MAX_PAGES && nextPath; page++) {
    let url: string;
    if (nextPath.startsWith("http")) {
      let parsed: URL;
      try {
        parsed = new URL(nextPath);
      } catch {
        throw new Error("Graph API returned an invalid nextLink URL");
      }
      if (parsed.protocol !== "https:" || parsed.host !== "graph.microsoft.com") {
        throw new Error(`Refusing to follow Graph nextLink to untrusted host: ${parsed.host}`);
      }
      url = parsed.toString();
    } else {
      url = `https://graph.microsoft.com/v1.0${nextPath}`;
    }

    if (seenNextLinks.has(url)) break;
    seenNextLinks.add(url);

    const token = await getToken();
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Graph API list rooms failed: ${response.status} ${text}`);
    }
    const body = (await response.json()) as GraphPlacesPage;
    for (const p of body.value ?? []) {
      if (!p.emailAddress) continue;
      const key = p.emailAddress.toLowerCase();
      if (seenAddresses.has(key)) continue;
      seenAddresses.add(key);
      all.push(p);
    }
    nextPath = body["@odata.nextLink"] ?? null;
    if (all.length >= MAX_ROOMS) break;
  }
  return all;
}

/**
 * Get calendar events for a room mailbox between start and end (UTC ISO strings).
 */
export async function getRoomCalendarEvents(
  mailboxAddress: string,
  startDateTime: string,
  endDateTime: string,
): Promise<GraphEvent[]> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — returning empty calendar");
    return [];
  }

  try {
    const params = new URLSearchParams({
      startDateTime,
      endDateTime,
      "$select": "id,subject,start,end",
      "$top": "100",
    });

    const result = await graphRequest<GraphCalendarView>(
      "GET",
      `/users/${encodeURIComponent(mailboxAddress)}/calendarView?${params}`,
    );
    return result.value ?? [];
  } catch (err) {
    logger.error({ err, mailboxAddress }, "Failed to fetch room calendar events — failing closed");
    throw err;
  }
}

/**
 * Create a calendar event directly on the room's mailbox calendar.
 * Returns the created event ID, or null on failure.
 */
export async function createRoomEvent(
  mailboxAddress: string,
  subject: string,
  startDateTime: string,
  endDateTime: string,
  organizerName: string,
  organizerEmail: string,
  body: string,
): Promise<string | null> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — skipping event creation");
    return null;
  }

  try {
    const event = await graphRequest<GraphEvent>(
      "POST",
      `/users/${encodeURIComponent(mailboxAddress)}/calendar/events`,
      {
        subject,
        start: { dateTime: startDateTime, timeZone: "UTC" },
        end: { dateTime: endDateTime, timeZone: "UTC" },
        body: {
          contentType: "text",
          content: `${body}\n\nBooker: ${organizerName} <${organizerEmail}>`,
        },
        showAs: "busy",
        isReminderOn: false,
        attendees: [
          {
            emailAddress: { name: organizerName, address: organizerEmail },
            type: "required",
          },
        ],
      },
    );
    return event.id;
  } catch (err) {
    logger.error({ err, mailboxAddress }, "Failed to create room calendar event");
    return null;
  }
}

/**
 * Update an existing calendar event on the room's mailbox.
 * Only provided fields are sent in the PATCH body.
 * Returns true on success, false on failure.
 */
export async function updateRoomEvent(
  mailboxAddress: string,
  eventId: string,
  updates: { subject?: string; body?: string; startDateTime?: string; endDateTime?: string },
): Promise<boolean> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — skipping event update");
    return false;
  }

  const patchBody: Record<string, unknown> = {};
  if (updates.subject !== undefined) {
    patchBody.subject = updates.subject;
  }
  if (updates.body !== undefined) {
    patchBody.body = { contentType: "text", content: updates.body };
  }
  if (updates.startDateTime !== undefined) {
    patchBody.start = { dateTime: updates.startDateTime, timeZone: "UTC" };
  }
  if (updates.endDateTime !== undefined) {
    patchBody.end = { dateTime: updates.endDateTime, timeZone: "UTC" };
  }

  if (Object.keys(patchBody).length === 0) return true;

  try {
    await graphRequest<GraphEvent>(
      "PATCH",
      `/users/${encodeURIComponent(mailboxAddress)}/calendar/events/${eventId}`,
      patchBody,
    );
    return true;
  } catch (err) {
    logger.error({ err, mailboxAddress, eventId }, "Failed to update room calendar event");
    return false;
  }
}

/**
 * Delete a calendar event from the room's mailbox.
 */
export async function deleteRoomEvent(
  mailboxAddress: string,
  eventId: string,
): Promise<void> {
  if (!isConfigured()) return;

  try {
    await graphRequest<void>(
      "DELETE",
      `/users/${encodeURIComponent(mailboxAddress)}/calendar/events/${eventId}`,
    );
  } catch (err) {
    logger.error({ err, mailboxAddress, eventId }, "Failed to delete room calendar event — propagating");
    throw err;
  }
}

/**
 * Send a notification email via Graph sendMail.
 * Requires MS_SENDER_EMAIL to be configured.
 */
export async function sendNotificationEmail(
  toName: string,
  toEmail: string,
  subject: string,
  content: string,
): Promise<void> {
  if (!isConfigured() || !senderEmail) {
    logger.info({ toEmail, subject }, "M365 not configured — skipping notification email");
    return;
  }

  try {
    await graphRequest<void>(
      "POST",
      `/users/${encodeURIComponent(senderEmail)}/sendMail`,
      {
        message: {
          subject,
          body: { contentType: "text", content },
          toRecipients: [
            { emailAddress: { name: toName, address: toEmail } },
          ],
        },
        saveToSentItems: false,
      },
    );
  } catch (err) {
    logger.error({ err, toEmail, subject }, "Failed to send notification email");
  }
}
