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
  building?: string;
  floorLabel?: string;
  floorNumber?: number;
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

export interface GraphAttendee {
  // "resource" marks the room mailbox (or other equipment resource) itself, not a person.
  type?: "required" | "optional" | "resource";
  emailAddress?: { name?: string; address?: string };
}

export interface GraphEventDetailed extends GraphEvent {
  isCancelled?: boolean;
  type?: "singleInstance" | "occurrence" | "exception" | "seriesMaster";
  seriesMasterId?: string | null;
  organizer?: { emailAddress?: { name?: string; address?: string } };
  attendees?: GraphAttendee[];
}

interface GraphCalendarViewPage {
  value: GraphEventDetailed[];
  "@odata.nextLink"?: string;
}

/**
 * List calendar events for a room mailbox between start and end (UTC ISO
 * strings), paginating through all results and selecting the extra fields the
 * two-way booking importer needs (organizer, cancellation flag, recurrence
 * grouping). Returns an empty array when Microsoft 365 is not configured.
 */
export async function listRoomCalendarEventsDetailed(
  mailboxAddress: string,
  startDateTime: string,
  endDateTime: string,
): Promise<GraphEventDetailed[]> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — returning empty calendar (detailed)");
    return [];
  }

  const all: GraphEventDetailed[] = [];
  const params = new URLSearchParams({
    startDateTime,
    endDateTime,
    "$select": "id,subject,start,end,isCancelled,type,seriesMasterId,organizer,attendees",
    "$top": "100",
  });
  let nextPath: string | null = `/users/${encodeURIComponent(mailboxAddress)}/calendarView?${params}`;
  const seenNextLinks = new Set<string>();
  const MAX_PAGES = 200;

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
      throw new Error(`Graph API calendarView failed: ${response.status} ${text}`);
    }
    const body = (await response.json()) as GraphCalendarViewPage;
    for (const ev of body.value ?? []) {
      if (ev.id) all.push(ev);
    }
    nextPath = body["@odata.nextLink"] ?? null;
  }

  return all;
}

/**
 * Create a calendar event directly on the room's mailbox calendar.
 * Returns the created event ID, or null on failure.
 */
export interface ExtraAttendee {
  email: string;
  displayName?: string | null;
  type: "required" | "optional";
}

export async function createRoomEvent(
  mailboxAddress: string,
  subject: string,
  startDateTime: string,
  endDateTime: string,
  organizerName: string,
  organizerEmail: string,
  body: string,
  extraAttendees: ExtraAttendee[] = [],
): Promise<string | null> {
  if (!isConfigured()) {
    logger.warn("M365 not configured — skipping event creation");
    return null;
  }

  // De-dupe attendees by email (case-insensitive), keeping the organizer first.
  const seen = new Set<string>([organizerEmail.toLowerCase()]);
  const attendees: Array<{
    emailAddress: { name?: string; address: string };
    type: "required" | "optional";
  }> = [
    { emailAddress: { name: organizerName, address: organizerEmail }, type: "required" },
  ];
  for (const a of extraAttendees) {
    if (!a.email) continue;
    const key = a.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    attendees.push({
      emailAddress: { name: a.displayName ?? undefined, address: a.email },
      type: a.type,
    });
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
        attendees,
      },
    );
    return event.id;
  } catch (err) {
    logger.error({ err, mailboxAddress }, "Failed to create room calendar event");
    return null;
  }
}

export interface DirectoryPerson {
  id?: string;
  displayName: string;
  email: string;
}

interface GraphUser {
  id: string;
  displayName?: string | null;
  mail?: string | null;
  userPrincipalName?: string | null;
}

interface GraphUsersResponse {
  value: GraphUser[];
}

/**
 * Search M365 directory for users by name or email. Requires Graph application
 * permission `User.Read.All` (admin consent). Returns up to `top` matches.
 */
export async function searchDirectoryPeople(
  query: string,
  top = 10,
): Promise<DirectoryPerson[]> {
  if (!isConfigured()) return [];
  const q = query.trim();
  if (q.length < 2) return [];

  // Escape single quotes for OData literals: ' -> ''
  const safe = q.replace(/'/g, "''");
  // Use $filter with startswith on common name/email fields. This is an
  // "advanced query" because it touches mail/userPrincipalName, which requires
  // ConsistencyLevel=eventual and $count=true. It works with User.Read.All
  // and is more reliable than $search across tenants.
  const filterExpr =
    `startswith(displayName,'${safe}') or ` +
    `startswith(givenName,'${safe}') or ` +
    `startswith(surname,'${safe}') or ` +
    `startswith(mail,'${safe}') or ` +
    `startswith(userPrincipalName,'${safe}')`;
  const params = new URLSearchParams({
    $filter: filterExpr,
    $select: "id,displayName,mail,userPrincipalName",
    $top: String(top),
    $count: "true",
  });

  const token = await getToken();
  const url = `https://graph.microsoft.com/v1.0/users?${params}`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ConsistencyLevel: "eventual",
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Graph directory search failed: ${response.status} ${text}`);
  }
  const body = (await response.json()) as GraphUsersResponse;
  const out: DirectoryPerson[] = [];
  for (const u of body.value ?? []) {
    const email = u.mail ?? u.userPrincipalName ?? "";
    if (!email) continue;
    out.push({
      id: u.id,
      displayName: u.displayName ?? email,
      email,
    });
  }
  return out;
}

/**
 * Update an existing calendar event on the room's mailbox.
 * Only provided fields are sent in the PATCH body.
 * Returns true on success, false on failure.
 */
export async function updateRoomEvent(
  mailboxAddress: string,
  eventId: string,
  updates: {
    subject?: string;
    body?: string;
    startDateTime?: string;
    endDateTime?: string;
    attendees?: Array<{
      organizerName: string;
      organizerEmail: string;
      extras: ExtraAttendee[];
    }>;
  },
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
  if (updates.attendees && updates.attendees.length > 0) {
    const a = updates.attendees[0];
    const seen = new Set<string>([a.organizerEmail.toLowerCase()]);
    const list: Array<{
      emailAddress: { name?: string; address: string };
      type: "required" | "optional";
    }> = [
      { emailAddress: { name: a.organizerName, address: a.organizerEmail }, type: "required" },
    ];
    for (const ex of a.extras) {
      if (!ex.email) continue;
      const key = ex.email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        emailAddress: { name: ex.displayName ?? undefined, address: ex.email },
        type: ex.type,
      });
    }
    patchBody.attendees = list;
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
 *
 * The content string is converted into branded HTML (with the configured
 * logo, colors, app name, and footer) using the email template. The first
 * line of `content` is treated as a greeting if it ends with a comma, and
 * blank-line-separated blocks become individual paragraphs.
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

  // Lazy imports to avoid a circular dependency at module load.
  const { db, brandingTable } = await import("@workspace/db");
  const { renderBrandedEmail } = await import("./emailTemplate");

  const [branding] = await db.select().from(brandingTable).limit(1);

  // Parse the legacy plain-text content into structured pieces so it lays
  // out nicely in HTML. Greeting line (ending in a comma) is split off,
  // indented "  Key: Value" lines become a details table, blank-line groups
  // become paragraphs, and the trailing line becomes the outro.
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let greeting: string | undefined;
  if (lines.length > 0 && /,\s*$/.test(lines[0]) && lines[0].length < 80) {
    greeting = lines.shift()!.trim();
    while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  }

  const paragraphs: string[] = [];
  const details: Array<{ label: string; value: string }> = [];
  let buffer: string[] = [];
  const flush = () => {
    if (buffer.length > 0) {
      paragraphs.push(buffer.join(" ").trim());
      buffer = [];
    }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (line.trim() === "") {
      flush();
      continue;
    }
    const indentedKv = /^\s{2,}([^:]{1,60}):\s+(.+)$/.exec(line);
    if (indentedKv && buffer.length === 0) {
      details.push({ label: indentedKv[1].trim(), value: indentedKv[2].trim() });
      continue;
    }
    buffer.push(line.trim());
  }
  flush();

  // If the last paragraph reads like a closing line ("If you have questions…"),
  // promote it to `outro` so it visually separates from the body.
  let outro: string | undefined;
  if (paragraphs.length > 0) {
    const last = paragraphs[paragraphs.length - 1];
    if (/^(if you have|please|thanks|welcome)/i.test(last) && last.length < 240) {
      outro = paragraphs.pop();
    }
  }

  const { html, text } = renderBrandedEmail(branding ?? null, subject, {
    greeting,
    paragraphs,
    details: details.length > 0 ? details : undefined,
    outro,
  });

  try {
    await graphRequest<void>(
      "POST",
      `/users/${encodeURIComponent(senderEmail)}/sendMail`,
      {
        message: {
          subject,
          body: { contentType: "html", content: html },
          toRecipients: [
            { emailAddress: { name: toName, address: toEmail } },
          ],
        },
        saveToSentItems: false,
      },
    );
    void text;
  } catch (err) {
    logger.error({ err, toEmail, subject }, "Failed to send notification email");
  }
}
