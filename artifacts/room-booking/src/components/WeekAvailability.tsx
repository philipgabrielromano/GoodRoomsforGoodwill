import { useMemo } from "react";
import { addDays, startOfWeek, format as formatLocal } from "date-fns";
import { useQueries } from "@tanstack/react-query";
import {
  getRoomAvailability,
  getGetRoomAvailabilityQueryKey,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { formatET, APP_TIMEZONE } from "@/lib/datetime";
import { toZonedTime } from "date-fns-tz";

type Slot = { start: string; end: string; available: boolean };

type Props = {
  roomId: number;
  enabled: boolean;
  /** Anchor date — week shown is the Sun–Sat ET week containing this date. */
  selectedDate: Date;
  /** Currently picked range (used for highlighting). */
  startTime: string | null;
  endTime: string | null;
  /** Called when the user clicks a slot. */
  onPickSlot: (date: Date, slot: Slot) => void;
  /** Called when the user navigates to a different week. */
  onChangeAnchor: (date: Date) => void;
};

type DayCell = {
  ymd: string;          // "yyyy-MM-dd" in ET, also the API query date
  dayLabel: string;     // "Mon"
  dateLabel: string;    // "12"
  fullLabel: string;    // "Mon, Mar 3"
  anchorDate: Date;     // local-noon Date that round-trips to ymd in any TZ
};

/** Build a Date anchored at local noon for a given yyyy-MM-dd. */
function localNoonFromYmd(ymd: string): Date {
  return new Date(`${ymd}T12:00:00`);
}

/** ET yyyy-MM-dd for a Date. */
function etYmd(d: Date): string {
  return formatET(d, "yyyy-MM-dd");
}

export function WeekAvailability({
  roomId,
  enabled,
  selectedDate,
  startTime,
  endTime,
  onPickSlot,
  onChangeAnchor,
}: Props) {
  const todayYmd = useMemo(() => etYmd(new Date()), []);
  const selectedYmd = useMemo(() => etYmd(selectedDate), [selectedDate]);

  // Build the 7-day window using ET-zoned math so weeks line up to ET calendar days.
  const days: DayCell[] = useMemo(() => {
    const selectedZoned = toZonedTime(selectedDate, APP_TIMEZONE);
    const weekStartZoned = startOfWeek(selectedZoned, { weekStartsOn: 0 });
    return Array.from({ length: 7 }, (_, i) => {
      const zoned = addDays(weekStartZoned, i);
      const ymd = formatLocal(zoned, "yyyy-MM-dd");
      return {
        ymd,
        dayLabel: formatLocal(zoned, "EEE"),
        dateLabel: formatLocal(zoned, "d"),
        fullLabel: formatLocal(zoned, "EEE, MMM d"),
        anchorDate: localNoonFromYmd(ymd),
      };
    });
  }, [selectedDate]);

  const queries = useQueries({
    queries: days.map(d => ({
      queryKey: getGetRoomAvailabilityQueryKey({ roomId, date: d.ymd }),
      queryFn: () => getRoomAvailability({ roomId, date: d.ymd }),
      staleTime: 60 * 1000,
      enabled: enabled && d.ymd >= todayYmd,
    })),
  });

  const isLoading = queries.some(q => q.isLoading && q.fetchStatus !== "idle");

  // Build a unified time-of-day axis from whichever day has the most slots.
  const axis = useMemo(() => {
    let template: Slot[] = [];
    for (const q of queries) {
      const slots = q.data?.slots ?? [];
      if (slots.length > template.length) template = slots;
    }
    return template.map(s => {
      // Use a compact hour-only label ("10 AM") for on-the-hour slots so it
      // never wraps in the narrow time column; otherwise show the minutes too.
      const minutes = formatET(s.start, "mm");
      const compact =
        minutes === "00" ? formatET(s.start, "h a") : formatET(s.start, "h:mm a");
      return {
        hhmm: formatET(s.start, "HH:mm"),
        label: compact,
      };
    });
  }, [queries]);

  // Index each day's slots by HH:mm (in ET) for quick lookup.
  const dayMaps = useMemo(() => {
    return queries.map(q => {
      const map = new Map<string, Slot>();
      for (const s of q.data?.slots ?? []) map.set(formatET(s.start, "HH:mm"), s);
      return map;
    });
  }, [queries]);

  const selectionStartMs = startTime ? new Date(startTime).getTime() : null;
  const selectionEndMs = endTime ? new Date(endTime).getTime() : null;

  function isInSelection(slot: Slot | undefined): boolean {
    if (!slot || selectionStartMs == null || selectionEndMs == null) return false;
    const s = new Date(slot.start).getTime();
    const e = new Date(slot.end).getTime();
    return s >= selectionStartMs && e <= selectionEndMs;
  }

  function gotoPrev() {
    const prevAnchor = new Date(days[0]!.anchorDate);
    prevAnchor.setDate(prevAnchor.getDate() - 7);
    onChangeAnchor(prevAnchor);
  }
  function gotoNext() {
    const nextAnchor = new Date(days[6]!.anchorDate);
    nextAnchor.setDate(nextAnchor.getDate() + 1);
    onChangeAnchor(nextAnchor);
  }
  function gotoToday() {
    onChangeAnchor(localNoonFromYmd(todayYmd));
  }

  const weekLabel = `${formatLocal(days[0]!.anchorDate, "MMM d")} – ${formatLocal(days[6]!.anchorDate, "MMM d, yyyy")}`;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={gotoPrev} aria-label="Previous week">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="text-sm font-medium min-w-[180px] text-center" aria-live="polite">
            {weekLabel}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={gotoNext} aria-label="Next week">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={gotoToday}>
            Today
          </Button>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
          <LegendDot className="bg-primary/80 border-primary" /> Selected
          <LegendDot className="bg-card border-border" /> Free
          <LegendDot className="bg-rose-200 dark:bg-rose-900/60 border-rose-300 dark:border-rose-800" /> Booked
          <LegendDot className="bg-muted border-border" /> Unavailable
        </div>
      </div>

      <div
        className="border rounded-md overflow-hidden bg-card"
        role="grid"
        aria-label={`Weekly availability for ${weekLabel}, times in Eastern Time`}
      >
        <div className="grid grid-cols-[60px_repeat(7,minmax(0,1fr))] text-xs">
          {/* Header row */}
          <div className="bg-muted/40 border-b px-2 py-2" role="columnheader" aria-label="Time" />
          {days.map((d, i) => {
            const isToday = d.ymd === todayYmd;
            const isPast = d.ymd < todayYmd;
            const isSelected = d.ymd === selectedYmd;
            return (
              <button
                key={i}
                type="button"
                role="columnheader"
                onClick={() => onChangeAnchor(d.anchorDate)}
                disabled={isPast}
                aria-label={`${d.fullLabel}${isToday ? ", today" : ""}${isPast ? ", past" : ""}${isSelected ? ", selected" : ""}`}
                aria-pressed={isSelected}
                className={[
                  "border-b border-l px-2 py-2 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
                  isPast ? "text-muted-foreground/50 cursor-not-allowed" : "hover:bg-primary/5",
                  isSelected ? "bg-primary/10" : "bg-muted/40",
                ].join(" ")}
              >
                <div className="font-medium">{d.dayLabel}</div>
                <div className={isToday ? "text-primary font-bold" : ""}>{d.dateLabel}</div>
              </button>
            );
          })}

          {/* Body */}
          {axis.length === 0 && !isLoading ? (
            <div className="col-span-8 py-10 text-center text-sm text-muted-foreground">
              No availability data for this week.
            </div>
          ) : (
            axis.map((row, rowIdx) => (
              <Row
                key={row.hhmm}
                rowIdx={rowIdx}
                row={row}
                days={days}
                dayMaps={dayMaps}
                isInSelection={isInSelection}
                onPickSlot={onPickSlot}
                todayYmd={todayYmd}
              />
            ))
          )}
          {isLoading && axis.length === 0 && (
            <div className="col-span-8 py-10 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Click any free slot to start a 30-minute meeting — adjust the length in the “When” panel below. Times in Eastern Time.
      </p>
    </div>
  );
}

function Row({
  rowIdx,
  row,
  days,
  dayMaps,
  isInSelection,
  onPickSlot,
  todayYmd,
}: {
  rowIdx: number;
  row: { hhmm: string; label: string };
  days: DayCell[];
  dayMaps: Map<string, Slot>[];
  isInSelection: (slot: Slot | undefined) => boolean;
  onPickSlot: (date: Date, slot: Slot) => void;
  todayYmd: string;
}) {
  // Show label every other row to reduce visual clutter.
  const showLabel = rowIdx % 2 === 0;
  return (
    <>
      <div
        className="border-t px-2 text-right text-[10px] text-muted-foreground font-mono h-6 flex items-center justify-end whitespace-nowrap"
        role="rowheader"
        aria-label={row.label}
      >
        {showLabel ? row.label : ""}
      </div>
      {days.map((d, i) => {
        const slot = dayMaps[i]?.get(row.hhmm);
        const isPast = d.ymd < todayYmd;
        const inSel = isInSelection(slot);
        let cls = "border-t border-l h-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset ";
        let disabled = true;
        let status = "unavailable";
        if (isPast || !slot) {
          cls += "bg-muted/40";
        } else if (inSel) {
          cls += "bg-primary/80 border-primary";
          disabled = false;
          status = "selected";
        } else if (!slot.available) {
          cls += "bg-rose-200 dark:bg-rose-900/60";
          status = "booked";
        } else {
          cls += "bg-card hover:bg-primary/20 cursor-pointer";
          disabled = false;
          status = "available";
        }
        return (
          <button
            key={i}
            type="button"
            role="gridcell"
            disabled={disabled}
            onClick={() => slot && onPickSlot(d.anchorDate, slot)}
            className={cls}
            aria-label={`${d.fullLabel}, ${row.label} ET — ${status}`}
            aria-pressed={inSel}
            title={`${d.fullLabel}, ${row.label} ET — ${status}`}
          />
        );
      })}
    </>
  );
}

function LegendDot({ className }: { className: string }) {
  return <span className={`inline-block h-3 w-3 rounded-sm border ${className}`} />;
}
