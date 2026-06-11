import { useMemo, useState } from "react";
import { addDays, format, parseISO } from "date-fns";
import {
  useListRooms,
  useListDayBookings,
  getListDayBookingsQueryKey,
  type Booking,
  type Room,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { formatET } from "@/lib/datetime";
import { AttendeeList } from "@/components/AttendeePicker";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Clock,
  MapPin,
  User as UserIcon,
  Users,
  StickyNote,
  LayoutGrid,
  Utensils,
  Projector,
  Coffee,
} from "lucide-react";

const HOUR_HEIGHT = 64; // px per hour
const MIN_COL_WIDTH = 200; // px
const GUTTER_WIDTH = 64; // px
const DEFAULT_START_HOUR = 7;
const DEFAULT_END_HOUR = 20;

/** Current calendar date (YYYY-MM-DD) in Eastern Time. */
function todayET(): string {
  return formatET(new Date(), "yyyy-MM-dd");
}

/**
 * Minutes-from-midnight for an instant, relative to the selected ET day.
 * Bookings that begin before / end after the day are clamped to the day edges.
 */
function dayMinutes(iso: string, dateStr: string, edge: "start" | "end"): number {
  const d = formatET(iso, "yyyy-MM-dd");
  if (d < dateStr) return 0;
  if (d > dateStr) return 24 * 60;
  return Number(formatET(iso, "H")) * 60 + Number(formatET(iso, "m"));
}

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const period = h < 12 ? "AM" : "PM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
}

type PositionedBooking = Booking & {
  startM: number;
  endM: number;
  lane: number;
  laneCount: number;
};

/**
 * Greedy interval lane packing so overlapping bookings render side-by-side.
 * `laneCount` is computed per overlap cluster (not globally), so an isolated
 * busy moment doesn't shrink every block in the column. Input must be sorted by start.
 */
function packLanes(bookings: { startM: number; endM: number }[]): { lane: number; laneCount: number }[] {
  const result: { lane: number; laneCount: number }[] = new Array(bookings.length);
  let i = 0;
  while (i < bookings.length) {
    const laneEnds: number[] = [];
    const clusterLanes: { idx: number; lane: number }[] = [];
    let clusterEnd = bookings[i].endM;
    let j = i;
    while (j < bookings.length && bookings[j].startM < clusterEnd) {
      let lane = laneEnds.findIndex((end) => end <= bookings[j].startM);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(bookings[j].endM);
      } else {
        laneEnds[lane] = bookings[j].endM;
      }
      clusterLanes.push({ idx: j, lane });
      clusterEnd = Math.max(clusterEnd, bookings[j].endM);
      j++;
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const { idx, lane } of clusterLanes) result[idx] = { lane, laneCount };
    i = j;
  }
  return result;
}

export default function Schedule() {
  const { user, isLoading: authLoading } = useAuth();
  const [dateStr, setDateStr] = useState<string>(todayET());
  const [selected, setSelected] = useState<Booking | null>(null);

  const { data: rooms, isLoading: roomsLoading } = useListRooms();
  const { data: bookings, isLoading: bookingsLoading } = useListDayBookings(
    { date: dateStr },
    {
      query: {
        enabled: !!user,
        queryKey: getListDayBookingsQueryKey({ date: dateStr }),
      },
    },
  );

  const activeRooms: Room[] = useMemo(
    () => (rooms ?? []).filter((r) => r.active),
    [rooms],
  );

  // Group + position bookings per room, and compute the visible time window.
  const { byRoom, startHour, endHour } = useMemo(() => {
    const confirmed = (bookings ?? []).filter((b) => b.status === "confirmed");

    let minM = DEFAULT_START_HOUR * 60;
    let maxM = DEFAULT_END_HOUR * 60;
    const grouped = new Map<number, PositionedBooking[]>();

    for (const b of confirmed) {
      const startM = dayMinutes(b.startAt, dateStr, "start");
      const endM = Math.max(startM + 15, dayMinutes(b.endAt, dateStr, "end"));
      minM = Math.min(minM, startM);
      maxM = Math.max(maxM, endM);
      const list = grouped.get(b.roomId) ?? [];
      list.push({ ...b, startM, endM, lane: 0, laneCount: 1 });
      grouped.set(b.roomId, list);
    }

    const byRoom = new Map<number, PositionedBooking[]>();
    for (const [roomId, list] of grouped) {
      list.sort((a, b) => a.startM - b.startM || a.endM - b.endM);
      const lanes = packLanes(list);
      byRoom.set(
        roomId,
        list.map((b, i) => ({ ...b, lane: lanes[i].lane, laneCount: lanes[i].laneCount })),
      );
    }

    const startHour = Math.max(0, Math.floor(minM / 60));
    const endHour = Math.min(24, Math.ceil(maxM / 60));
    return { byRoom, startHour, endHour };
  }, [bookings, dateStr]);

  const hours = useMemo(() => {
    const arr: number[] = [];
    for (let h = startHour; h <= endHour; h++) arr.push(h);
    return arr;
  }, [startHour, endHour]);

  const windowStartM = startHour * 60;
  const boardHeight = (endHour - startHour) * HOUR_HEIGHT;

  // Now-line (only when viewing today).
  const isToday = dateStr === todayET();
  const nowOffset = useMemo(() => {
    if (!isToday) return null;
    const nowM = Number(formatET(new Date(), "H")) * 60 + Number(formatET(new Date(), "m"));
    if (nowM < windowStartM || nowM > endHour * 60) return null;
    return ((nowM - windowStartM) / 60) * HOUR_HEIGHT;
  }, [isToday, windowStartM, endHour]);

  const goPrev = () => setDateStr(format(addDays(parseISO(dateStr), -1), "yyyy-MM-dd"));
  const goNext = () => setDateStr(format(addDays(parseISO(dateStr), 1), "yyyy-MM-dd"));
  const goToday = () => setDateStr(todayET());

  const headerDate = useMemo(() => {
    const d = parseISO(dateStr);
    return {
      weekday: format(d, "EEEE"),
      full: format(d, "MMMM d, yyyy"),
    };
  }, [dateStr]);

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }

  if (!user) {
    return (
      <Card className="p-10 text-center">
        <CalendarDays className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Sign in to view the schedule</h2>
        <p className="text-sm text-muted-foreground">
          The room schedule is available to signed-in staff.
        </p>
      </Card>
    );
  }

  const isLoading = roomsLoading || bookingsLoading;

  return (
    <div className="space-y-6">
      {/* Header + day navigation */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <LayoutGrid className="h-6 w-6 text-primary" />
            Schedule
          </h1>
          <p className="text-sm text-muted-foreground">
            Daily room bookings at a glance · times shown in Eastern Time
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={goPrev} title="Previous day" aria-label="Previous day">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-[200px] text-center">
            <div className="text-sm font-semibold leading-tight">{headerDate.weekday}</div>
            <div className="text-xs text-muted-foreground">{headerDate.full}</div>
          </div>
          <Button variant="outline" size="icon" onClick={goNext} title="Next day" aria-label="Next day">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant={isToday ? "secondary" : "default"}
            size="sm"
            onClick={goToday}
            disabled={isToday}
            className="ml-1"
          >
            Today
          </Button>
        </div>
      </div>

      {/* Board */}
      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-3 p-6">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-[420px] w-full" />
          </div>
        ) : activeRooms.length === 0 ? (
          <div className="p-12 text-center">
            <MapPin className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No active rooms to display.</p>
          </div>
        ) : (
          <div className="max-h-[72vh] overflow-auto">
            <div style={{ minWidth: GUTTER_WIDTH + activeRooms.length * MIN_COL_WIDTH }}>
              {/* Room header row */}
              <div className="sticky top-0 z-20 flex border-b bg-card/95 backdrop-blur">
                <div
                  className="shrink-0 border-r bg-card"
                  style={{ width: GUTTER_WIDTH }}
                />
                {activeRooms.map((room) => (
                  <div
                    key={room.id}
                    className="flex-1 border-r px-3 py-2 last:border-r-0"
                    style={{ minWidth: MIN_COL_WIDTH }}
                  >
                    <div className="truncate text-sm font-semibold" title={room.displayName}>
                      {room.displayName}
                    </div>
                    <div className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                      <Users className="h-3 w-3" />
                      {room.capacity}
                      {room.floor ? <span className="ml-1 truncate">· {room.floor}</span> : null}
                    </div>
                  </div>
                ))}
              </div>

              {/* Grid body */}
              <div className="relative flex">
                {/* Hour gutter */}
                <div className="shrink-0 border-r bg-card" style={{ width: GUTTER_WIDTH, height: boardHeight }}>
                  {hours.map((h) => (
                    <div
                      key={h}
                      className="relative -translate-y-2 pr-2 text-right text-[11px] tabular-nums text-muted-foreground"
                      style={{ height: HOUR_HEIGHT }}
                    >
                      {h < endHour ? formatHourLabel(h) : ""}
                    </div>
                  ))}
                </div>

                {/* Room columns */}
                {activeRooms.map((room) => {
                  const items = byRoom.get(room.id) ?? [];
                  return (
                    <div
                      key={room.id}
                      className="relative flex-1 border-r last:border-r-0"
                      style={{ minWidth: MIN_COL_WIDTH, height: boardHeight }}
                    >
                      {/* Hour gridlines */}
                      {hours.slice(0, -1).map((h, i) => (
                        <div
                          key={h}
                          className="absolute left-0 right-0 border-t border-border/60"
                          style={{ top: i * HOUR_HEIGHT }}
                        />
                      ))}

                      {/* Booking blocks */}
                      {items.map((b) => {
                        const top = ((b.startM - windowStartM) / 60) * HOUR_HEIGHT;
                        const height = Math.max(22, ((b.endM - b.startM) / 60) * HOUR_HEIGHT - 2);
                        const widthPct = 100 / b.laneCount;
                        const attendeeCount = b.attendees?.length ?? 0;
                        const hasEquipment = (b.equipment?.length ?? 0) > 0;
                        const hasRefreshments = (b.refreshments?.length ?? 0) > 0;
                        const hasFoodTables = (b.beverageFoodTables ?? 0) > 0;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => setSelected(b)}
                            className="absolute flex flex-col overflow-hidden rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-left transition-colors hover:bg-primary/20 focus:outline-none focus:ring-2 focus:ring-primary/50"
                            style={{
                              top,
                              height,
                              left: `calc(${b.lane * widthPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                            }}
                            title={`${b.title} · ${formatET(b.startAt, "h:mm a")}–${formatET(b.endAt, "h:mm a")}`}
                          >
                            <div className="truncate text-xs font-semibold text-primary">
                              {b.title}
                            </div>
                            <div className="truncate text-[11px] text-primary/80">
                              {formatET(b.startAt, "h:mm a")}–{formatET(b.endAt, "h:mm a")}
                            </div>
                            {height > 38 && b.bookedByName ? (
                              <div className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                                <UserIcon className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">{b.bookedByName}</span>
                              </div>
                            ) : null}
                            {height > 58 ? (
                              <div className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                                <Users className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">
                                  {b.seatsNeeded} seat{b.seatsNeeded !== 1 ? "s" : ""}
                                  {b.setupConfig ? (
                                    <span className="capitalize"> · {b.setupConfig.replace(/-/g, " ")}</span>
                                  ) : null}
                                </span>
                              </div>
                            ) : null}
                            {height > 78 && (attendeeCount > 0 || hasEquipment || hasRefreshments || hasFoodTables) ? (
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                                {attendeeCount > 0 ? (
                                  <span className="inline-flex items-center gap-0.5" title={`${attendeeCount} attendee${attendeeCount !== 1 ? "s" : ""}`}>
                                    <Users className="h-2.5 w-2.5" />
                                    {attendeeCount}
                                  </span>
                                ) : null}
                                {hasEquipment ? <Projector className="h-2.5 w-2.5" /> : null}
                                {hasRefreshments ? <Coffee className="h-2.5 w-2.5" /> : null}
                                {hasFoodTables ? <Utensils className="h-2.5 w-2.5" /> : null}
                              </div>
                            ) : null}
                            {height > 104 && b.notes ? (
                              <div className="mt-0.5 truncate text-[10px] italic text-muted-foreground">
                                {b.notes}
                              </div>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}

                {/* Now-line */}
                {nowOffset !== null && (
                  <div
                    className="pointer-events-none absolute z-10 flex items-center"
                    style={{ top: nowOffset, left: GUTTER_WIDTH, right: 0 }}
                  >
                    <div className="-ml-1 h-2 w-2 rounded-full bg-red-500" />
                    <div className="h-px flex-1 bg-red-500" />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Booking detail dialog */}
      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-md">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-start justify-between gap-3">
                  <span className="break-words">{selected.title}</span>
                  <Badge variant="default" className="shrink-0 border-primary/20 bg-primary/10 text-primary hover:bg-primary/20">
                    Confirmed
                  </Badge>
                </DialogTitle>
                <DialogDescription className="sr-only">Booking details</DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-sm">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="font-medium">{selected.roomName}</span>
                </div>
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>{formatET(selected.startAt, "EEEE, MMMM d, yyyy")}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>
                    {formatET(selected.startAt, "h:mm a")} – {formatET(selected.endAt, "h:mm a")}
                  </span>
                </div>
                {selected.bookedByName ? (
                  <div className="flex items-center gap-2">
                    <UserIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>
                      {selected.bookedByName}
                      {selected.bookedByEmail ? (
                        <span className="text-muted-foreground"> · {selected.bookedByEmail}</span>
                      ) : null}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span>
                    {selected.seatsNeeded} seat{selected.seatsNeeded !== 1 ? "s" : ""}
                    {selected.setupConfig ? (
                      <span className="capitalize text-muted-foreground">
                        {" "}· {selected.setupConfig.replace(/-/g, " ")}
                      </span>
                    ) : null}
                  </span>
                </div>
                {(selected.beverageFoodTables ?? 0) > 0 ? (
                  <div className="flex items-center gap-2">
                    <Utensils className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>
                      {selected.beverageFoodTables} beverage/food table{selected.beverageFoodTables !== 1 ? "s" : ""}
                    </span>
                  </div>
                ) : null}
                {selected.equipment && selected.equipment.length > 0 ? (
                  <div className="flex items-start gap-2">
                    <Projector className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>{selected.equipment.join(", ")}</span>
                  </div>
                ) : null}
                {selected.refreshments && selected.refreshments.length > 0 ? (
                  <div className="flex items-start gap-2">
                    <Coffee className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span>
                      {selected.refreshments.map(r => `${r.name} ×${r.quantity}`).join(", ")}
                      <span className="text-muted-foreground">
                        {" "}· ${(selected.refreshments.reduce((sum, r) => sum + r.unitPriceCents * r.quantity, 0) / 100).toFixed(2)}
                      </span>
                    </span>
                  </div>
                ) : null}
                {selected.notes ? (
                  <div className="flex items-start gap-2">
                    <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="whitespace-pre-wrap break-words">{selected.notes}</span>
                  </div>
                ) : null}
                {selected.attendees && selected.attendees.length > 0 ? (
                  <div className="border-t pt-3">
                    <div className="mb-2 text-xs font-medium text-muted-foreground">
                      Attendees ({selected.attendees.length})
                    </div>
                    <AttendeeList attendees={selected.attendees} />
                  </div>
                ) : null}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
