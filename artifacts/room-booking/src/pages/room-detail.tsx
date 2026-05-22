import { useState, useEffect, useMemo } from "react";
import { useLocation, useParams } from "wouter";
import { useAuth } from "@/lib/auth";
import { 
  useGetRoom, 
  useGetRoomAvailability, 
  useGetRoomStats,
  useCreateBooking,
  useListRooms,
  useListSetupConfigs,
  getRoomAvailability,
  getGetRoomQueryKey,
  getGetRoomAvailabilityQueryKey,
  getGetRoomStatsQueryKey,
  getListRoomsQueryKey,
} from "@workspace/api-client-react";
import type { AttendeeInput } from "@workspace/api-client-react";
import { AttendeePicker } from "@/components/AttendeePicker";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Users, Building, Layers, ArrowLeft, Calendar as CalendarIcon, Clock, Check, Info, Loader2, Repeat, PlusCircle, ChevronDown, ChevronUp, AlertTriangle } from "lucide-react";
import { format, parseISO, addDays, getDay } from "date-fns";
import { formatET } from "@/lib/datetime";
import { WeekAvailability } from "@/components/WeekAvailability";
import { toast } from "sonner";
import { useQueryClient, useQueries } from "@tanstack/react-query";


const DAYS_OF_WEEK = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

export default function RoomDetail() {
  const { user, isLoading: authLoading } = useAuth();
  const [location, setLocation] = useLocation();
  const params = useParams();
  const roomId = parseInt(params.id || "0", 10);
  const queryClient = useQueryClient();

  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  
  // Booking form state
  const [title, setTitle] = useState("");
  const [seatsNeeded, setSeatsNeeded] = useState("");
  const [setupConfig, setSetupConfig] = useState("");
  const [notes, setNotes] = useState("");
  const [startTime, setStartTime] = useState<string | null>(null);
  const [endTime, setEndTime] = useState<string | null>(null);

  // Recurrence state
  const [enableRecurrence, setEnableRecurrence] = useState(false);
  const [recurrenceType, setRecurrenceType] = useState<"daily" | "weekly" | "custom">("weekly");
  const [recurrenceEndMode, setRecurrenceEndMode] = useState<"date" | "count">("date");
  const [recurrenceEndDate, setRecurrenceEndDate] = useState("");
  const [recurrenceCount, setRecurrenceCount] = useState("10");
  const [customDays, setCustomDays] = useState<number[]>([]);

  // Recurrence preview state
  const [occurrencesOpen, setOccurrencesOpen] = useState(false);
  const [skipConflicts, setSkipConflicts] = useState(false);

  // Multi-room state
  const [additionalRoomIds, setAdditionalRoomIds] = useState<number[]>([]);

  // Attendees state
  const [attendees, setAttendees] = useState<AttendeeInput[]>([]);

  useEffect(() => {
    if (!authLoading && !user) {
      setLocation("/login");
    }
  }, [user, authLoading, setLocation]);

  const { data: setupCatalog } = useListSetupConfigs();
  const { data: room, isLoading: roomLoading } = useGetRoom(roomId, {
    query: {
      enabled: !!roomId && !!user,
      queryKey: getGetRoomQueryKey(roomId)
    }
  });

  const dateStr = format(selectedDate, "yyyy-MM-dd");
  const { data: availability, isLoading: availabilityLoading } = useGetRoomAvailability({ roomId, date: dateStr }, {
    query: {
      enabled: !!roomId && !!user,
      queryKey: getGetRoomAvailabilityQueryKey({ roomId, date: dateStr })
    }
  });

  const { data: stats } = useGetRoomStats(roomId, {
    query: {
      queryKey: getGetRoomStatsQueryKey(roomId),
      enabled: !!roomId && !!user,
    }
  });

  const { data: allRooms } = useListRooms({
    query: { enabled: !!user, queryKey: getListRoomsQueryKey() }
  });

  const otherRooms = (allRooms ?? []).filter(r => r.id !== roomId && r.active);

  const createBooking = useCreateBooking();

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startTime || !endTime) {
      toast.error("Please select a start and end time.");
      return;
    }

    if (enableRecurrence) {
      if (recurrenceEndMode === "date" && !recurrenceEndDate) {
        toast.error("Please enter a recurrence end date.");
        return;
      }
      if (recurrenceEndMode === "count") {
        const n = parseInt(recurrenceCount, 10);
        if (isNaN(n) || n < 1 || n > 104) {
          toast.error("Please enter a number of occurrences between 1 and 104.");
          return;
        }
      }
      if (recurrenceType === "custom" && customDays.length === 0) {
        toast.error("Please select at least one day of the week for custom recurrence.");
        return;
      }
    }
    
    const skipList =
      enableRecurrence && skipConflicts && conflictingDates.size > 0
        ? Array.from(conflictingDates)
        : [];
    const bookedCount = enableRecurrence
      ? Math.max(0, occurrences.length - skipList.length)
      : 1;

    if (enableRecurrence && skipList.length > 0 && bookedCount === 0) {
      toast.error("All occurrences have conflicts.", {
        description: "There are no dates left to book once conflicts are skipped.",
      });
      return;
    }

    try {
      await createBooking.mutateAsync({
        data: {
          roomId,
          title,
          seatsNeeded: parseInt(seatsNeeded, 10),
          setupConfig,
          startAt: startTime,
          endAt: endTime,
          notes: notes || undefined,
          recurrence: enableRecurrence
            ? ({
                type: recurrenceType,
                endDate: recurrenceEndMode === "date" ? recurrenceEndDate : undefined,
                occurrenceCount: recurrenceEndMode === "count" ? parseInt(recurrenceCount, 10) : undefined,
                daysOfWeek: recurrenceType === "custom" ? customDays : undefined,
                skipDates: skipList.length > 0 ? skipList : undefined,
              } as never)
            : undefined,
          additionalRoomIds: additionalRoomIds.length > 0 ? additionalRoomIds : undefined,
          attendees: attendees.length > 0 ? attendees : undefined,
        }
      });

      const isRecurring = enableRecurrence;
      const isMultiRoom = additionalRoomIds.length > 0;
      let desc = `You have booked ${room?.displayName}.`;
      if (isRecurring && isMultiRoom) desc = `Series created across ${1 + additionalRoomIds.length} rooms (${bookedCount} date${bookedCount !== 1 ? "s" : ""} each).`;
      else if (isRecurring) desc = `Recurring series created for ${room?.displayName} — ${bookedCount} date${bookedCount !== 1 ? "s" : ""} booked.`;
      else if (isMultiRoom) desc = `Booked ${1 + additionalRoomIds.length} rooms for this event.`;

      if (isRecurring && skipList.length > 0) {
        desc += ` Skipped ${skipList.length} conflicting date${skipList.length !== 1 ? "s" : ""}: ${skipList
          .slice(0, 3)
          .map(d => format(parseISO(d), "MMM d"))
          .join(", ")}${skipList.length > 3 ? `, +${skipList.length - 3} more` : ""}.`;
      }

      toast.success("Booking confirmed!", { description: desc });
      queryClient.invalidateQueries({ queryKey: getGetRoomAvailabilityQueryKey({ roomId, date: dateStr }) });
      setLocation("/bookings");
    } catch (error: unknown) {
      const msg = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error("Failed to book room.", { description: msg ?? "The room might no longer be available." });
    }
  };

  const handleSlotClick = (slot: { start: string; end: string; available: boolean }) => {
    if (!slot.available) return;

    const slots = availability?.slots ?? [];

    if (startTime && endTime) {
      setStartTime(slot.start);
      setEndTime(null);
      return;
    }

    if (!startTime) {
      setStartTime(slot.start);
      setEndTime(null);
      return;
    }

    if (slot.start === startTime) {
      setEndTime(slot.end);
      return;
    }

    const clickedAfterStart = new Date(slot.start) > new Date(startTime);
    const rangeStart = clickedAfterStart ? startTime : slot.start;
    const rangeEnd = clickedAfterStart ? slot.end : (
      slots.find(s => s.start === startTime)?.end ?? slot.end
    );

    const rangeSlots = slots.filter(s =>
      new Date(s.start) >= new Date(rangeStart) &&
      new Date(s.end) <= new Date(rangeEnd),
    );

    const allAvailable = rangeSlots.every(s => s.available);
    if (!allAvailable) {
      setStartTime(slot.start);
      setEndTime(null);
      return;
    }

    setStartTime(rangeStart);
    setEndTime(rangeEnd);
  };

  const isSlotInSelection = (slot: { start: string; end: string }) => {
    if (!startTime) return false;
    const activeEnd = endTime ?? (availability?.slots.find(s => s.start === startTime)?.end);
    if (!activeEnd) return false;
    return new Date(slot.start) >= new Date(startTime) && new Date(slot.end) <= new Date(activeEnd);
  };

  const toggleAdditionalRoom = (id: number) => {
    setAdditionalRoomIds(prev =>
      prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]
    );
  };

  const toggleCustomDay = (day: number) => {
    setCustomDays(prev =>
      prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]
    );
  };

  const MAX_OCCURRENCES = 104;

  const computeOccurrences = (): Date[] => {
    if (!enableRecurrence) return [];

    const parsedCount = parseInt(recurrenceCount, 10);
    const maxCount = recurrenceEndMode === "count"
      ? (isNaN(parsedCount) || parsedCount < 1 ? 0 : Math.min(parsedCount, MAX_OCCURRENCES))
      : MAX_OCCURRENCES;

    if (recurrenceEndMode === "count" && maxCount === 0) return [];

    const endBoundary = recurrenceEndMode === "date"
      ? (recurrenceEndDate ? new Date(recurrenceEndDate + "T23:59:59") : null)
      : new Date(8640000000000000);

    if (!endBoundary || isNaN(endBoundary.getTime())) return [];

    const dates: Date[] = [];
    let cursor = new Date(selectedDate);
    cursor.setHours(0, 0, 0, 0);

    if (recurrenceType === "daily") {
      while (cursor <= endBoundary && dates.length < maxCount) {
        dates.push(new Date(cursor));
        cursor = addDays(cursor, 1);
      }
    } else if (recurrenceType === "weekly") {
      while (cursor <= endBoundary && dates.length < maxCount) {
        dates.push(new Date(cursor));
        cursor = addDays(cursor, 7);
      }
    } else if (recurrenceType === "custom") {
      if (customDays.length === 0) return [];
      while (cursor <= endBoundary && dates.length < maxCount) {
        if (customDays.includes(getDay(cursor))) {
          dates.push(new Date(cursor));
        }
        cursor = addDays(cursor, 1);
      }
    }
    return dates;
  };

  const occurrences = computeOccurrences();
  const occurrencesCapped = recurrenceEndMode === "date" && occurrences.length === MAX_OCCURRENCES;

  // Extract clock time from the selected start/end (UTC HH:MM:SS) for cross-date comparison
  const startTimeUTC = startTime ? startTime.substring(11, 19) : null;
  const endTimeUTC = endTime ? endTime.substring(11, 19) : null;

  const occurrenceDateStrings = useMemo(
    () => occurrences.map(d => format(d, "yyyy-MM-dd")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [occurrences.map(d => d.getTime()).join(",")]
  );

  const AVAILABILITY_CONCURRENCY = 10;
  const [enabledAvailabilityCount, setEnabledAvailabilityCount] = useState(AVAILABILITY_CONCURRENCY);

  useEffect(() => {
    setEnabledAvailabilityCount(AVAILABILITY_CONCURRENCY);
  }, [occurrenceDateStrings, roomId, startTime, endTime]);

  const occurrenceAvailabilityQueries = useQueries({
    queries:
      startTime && endTime && occurrences.length > 0
        ? occurrenceDateStrings.map((dateStr, i) => ({
            queryKey: getGetRoomAvailabilityQueryKey({ roomId, date: dateStr }),
            queryFn: () => getRoomAvailability({ roomId, date: dateStr }),
            staleTime: 2 * 60 * 1000,
            enabled: i < enabledAvailabilityCount,
          }))
        : [],
  });

  const settledAvailabilityCount = occurrenceAvailabilityQueries.filter(
    q => q.isSuccess || q.isError,
  ).length;

  useEffect(() => {
    if (occurrenceDateStrings.length === 0) return;
    const target = Math.min(
      settledAvailabilityCount + AVAILABILITY_CONCURRENCY,
      occurrenceDateStrings.length,
    );
    if (target > enabledAvailabilityCount) {
      setEnabledAvailabilityCount(target);
    }
  }, [settledAvailabilityCount, occurrenceDateStrings.length, enabledAvailabilityCount]);

  const conflictingDates = useMemo(() => {
    if (!startTimeUTC || !endTimeUTC) return new Set<string>();
    const conflicts = new Set<string>();
    occurrenceDateStrings.forEach((dateStr, i) => {
      const result = occurrenceAvailabilityQueries[i];
      if (!result?.data) return;
      const occStart = `${dateStr}T${startTimeUTC}Z`;
      const occEnd = `${dateStr}T${endTimeUTC}Z`;
      const hasConflict = result.data.slots.some(
        slot =>
          !slot.available &&
          new Date(slot.start) < new Date(occEnd) &&
          new Date(slot.end) > new Date(occStart)
      );
      if (hasConflict) conflicts.add(dateStr);
    });
    return conflicts;
  }, [occurrenceAvailabilityQueries, occurrenceDateStrings, startTimeUTC, endTimeUTC]);

  const conflictCount = conflictingDates.size;
  const checkedCount = occurrenceAvailabilityQueries.filter(q => q.data).length;
  const availabilityChecksInProgress =
    startTime !== null &&
    endTime !== null &&
    occurrences.length > 0 &&
    checkedCount < occurrences.length;

  if (authLoading || roomLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user || !room) return null;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-5xl mx-auto">
      <Button variant="ghost" className="mb-2 -ml-4" onClick={() => setLocation("/")}>
        <ArrowLeft className="h-4 w-4 mr-2" /> Back to Spaces
      </Button>

      <div className="flex flex-col md:flex-row gap-6">
        <div className="flex-1 space-y-6">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight">{room.displayName}</h1>
              <Badge variant={room.active ? "default" : "secondary"}>
                {room.active ? "Available" : "Offline"}
              </Badge>
            </div>
            <p className="text-muted-foreground mt-2">{room.description || "No description provided."}</p>
          </div>

          <div className="flex flex-wrap gap-4 text-sm">
            <div className="flex items-center gap-2 bg-muted/50 px-3 py-1.5 rounded-md">
              <Users className="h-4 w-4 text-primary" />
              <span className="font-medium">{room.capacity} seats</span>
            </div>
            {room.building && (
              <div className="flex items-center gap-2 bg-muted/50 px-3 py-1.5 rounded-md">
                <Building className="h-4 w-4 text-primary" />
                <span className="font-medium">{room.building}</span>
              </div>
            )}
            {room.floor && (
              <div className="flex items-center gap-2 bg-muted/50 px-3 py-1.5 rounded-md">
                <Layers className="h-4 w-4 text-primary" />
                <span className="font-medium">Floor {room.floor}</span>
              </div>
            )}
          </div>

          {stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Bookings (Month)</p>
                <p className="text-xl font-semibold mt-1">{stats.bookingsThisMonth}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Avg Duration</p>
                <p className="text-xl font-semibold mt-1">{stats.averageDurationMinutes}m</p>
              </div>
            </div>
          )}
          
          <Card className="border-border/50">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <CalendarIcon className="h-5 w-5 text-primary" /> Week at a Glance
              </CardTitle>
              <CardDescription>See where this room is free across the week — click any open slot to start a booking.</CardDescription>
            </CardHeader>
            <CardContent>
              <WeekAvailability
                roomId={roomId}
                enabled={!!user && !!roomId}
                selectedDate={selectedDate}
                startTime={startTime}
                endTime={endTime}
                onPickSlot={(date, slot) => {
                  setSelectedDate(date);
                  setStartTime(slot.start);
                  setEndTime(slot.end);
                }}
                onChangeAnchor={(d) => setSelectedDate(d)}
              />
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <CalendarIcon className="h-5 w-5 text-primary" /> Select Date & Time
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col md:flex-row gap-8">
                <div className="w-full md:w-auto flex justify-center">
                  <Calendar
                    mode="single"
                    selected={selectedDate}
                    onSelect={(date) => date && setSelectedDate(date)}
                    className="border rounded-md"
                    disabled={(date) => date < new Date(new Date().setHours(0, 0, 0, 0))}
                  />
                </div>
                
                <div className="flex-1 space-y-4">
                  <h3 className="font-medium flex items-center gap-2">
                    <Clock className="h-4 w-4" /> Availability for {format(selectedDate, "MMM d, yyyy")}
                  </h3>
                  
                  {availabilityLoading ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                  ) : availability?.slots.length === 0 ? (
                    <div className="text-center py-8 bg-muted/30 rounded-md border border-dashed">
                      <p className="text-muted-foreground text-sm">No slots available on this date.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {availability?.slots.map((slot, i) => {
                        const inSelection = isSlotInSelection(slot);
                        const isStart = slot.start === startTime;
                        return (
                          <button
                            key={i}
                            type="button"
                            disabled={!slot.available}
                            onClick={() => handleSlotClick(slot)}
                            className={`
                              text-xs py-2 px-1 rounded-md border transition-all font-mono
                              ${!slot.available
                                ? "bg-muted text-muted-foreground/50 cursor-not-allowed opacity-50"
                                : inSelection
                                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                  : isStart && !endTime
                                    ? "bg-primary/30 text-primary border-primary/50 ring-1 ring-primary/40"
                                    : "hover:border-primary/50 hover:bg-primary/5 border-border bg-card"}
                            `}
                          >
                            {formatET(slot.start, "h:mm a")}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {startTime && !endTime && (
                    <p className="text-xs text-muted-foreground mt-2 text-center">
                      Start: <span className="font-medium text-primary">{formatET(startTime, "h:mm a")} ET</span> — click another slot to set the end time, or click the same slot for 30 min.
                    </p>
                  )}
                  {startTime && endTime && (
                    <div className="mt-4 p-3 bg-primary/10 border border-primary/20 rounded-md flex items-start gap-3">
                      <Check className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium text-primary">Selected Time</p>
                        <p className="text-sm">
                          {formatET(startTime, "h:mm a")} – {formatET(endTime, "h:mm a")} ET
                          <span className="ml-2 text-muted-foreground">
                            ({Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 60000)} min)
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">Click any slot to change your selection.</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="w-full md:w-80 shrink-0">
          <Card className="sticky top-24 border-primary/20 shadow-md">
            <form onSubmit={handleBook}>
              <CardHeader className="bg-muted/30 pb-4 border-b">
                <CardTitle>Book Space</CardTitle>
                <CardDescription>Complete details to confirm your reservation.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 pt-4">
                <div className="space-y-2">
                  <Label htmlFor="title">Meeting Title *</Label>
                  <Input 
                    id="title" 
                    placeholder="Q3 Planning" 
                    value={title} 
                    onChange={e => setTitle(e.target.value)} 
                    required 
                  />
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="seats">Seats Needed *</Label>
                  <Input 
                    id="seats" 
                    type="number" 
                    min="1" 
                    max={room.capacity}
                    placeholder={`Max ${room.capacity}`}
                    value={seatsNeeded} 
                    onChange={e => setSeatsNeeded(e.target.value)} 
                    required 
                  />
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="setup">Room Setup *</Label>
                  <Select value={setupConfig} onValueChange={setSetupConfig} required>
                    <SelectTrigger id="setup">
                      <SelectValue placeholder="Select layout" />
                    </SelectTrigger>
                    <SelectContent>
                      {room.setupOptions.map(opt => {
                        const match = (setupCatalog ?? []).find(o => o.value === opt);
                        return <SelectItem key={opt} value={opt}>{match?.label ?? opt}</SelectItem>;
                      })}
                    </SelectContent>
                  </Select>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="notes">Notes (Optional)</Label>
                  <Textarea 
                    id="notes" 
                    placeholder="Any special requirements..." 
                    value={notes} 
                    onChange={e => setNotes(e.target.value)}
                    className="resize-none h-20"
                  />
                </div>

                <AttendeePicker
                  value={attendees}
                  onChange={setAttendees}
                  organizerEmail={user?.email}
                />

                {/* Recurrence */}
                <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="enableRecurrence"
                      checked={enableRecurrence}
                      onCheckedChange={v => setEnableRecurrence(!!v)}
                    />
                    <Label htmlFor="enableRecurrence" className="flex items-center gap-1.5 cursor-pointer font-medium">
                      <Repeat className="h-3.5 w-3.5 text-primary" /> Recurring booking
                    </Label>
                  </div>

                  {enableRecurrence && (
                    <div className="space-y-3 pt-1">
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Repeat</Label>
                        <Select value={recurrenceType} onValueChange={v => setRecurrenceType(v as "daily" | "weekly" | "custom")}>
                          <SelectTrigger className="h-8 text-sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="daily">Daily</SelectItem>
                            <SelectItem value="weekly">Weekly (same day)</SelectItem>
                            <SelectItem value="custom">Custom days</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {recurrenceType === "custom" && (
                        <div className="space-y-1.5">
                          <Label className="text-xs text-muted-foreground">Days of week</Label>
                          <div className="flex flex-wrap gap-1">
                            {DAYS_OF_WEEK.map(d => (
                              <button
                                key={d.value}
                                type="button"
                                onClick={() => toggleCustomDay(d.value)}
                                className={`text-xs px-2 py-1 rounded border transition-colors ${
                                  customDays.includes(d.value)
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : "border-border bg-card hover:bg-muted"
                                }`}
                              >
                                {d.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">End condition</Label>
                        <div className="flex gap-1 p-0.5 rounded-md bg-muted border border-border">
                          <button
                            type="button"
                            onClick={() => setRecurrenceEndMode("date")}
                            className={`flex-1 text-xs py-1 rounded transition-colors ${
                              recurrenceEndMode === "date"
                                ? "bg-background text-foreground shadow-sm font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            By date
                          </button>
                          <button
                            type="button"
                            onClick={() => setRecurrenceEndMode("count")}
                            className={`flex-1 text-xs py-1 rounded transition-colors ${
                              recurrenceEndMode === "count"
                                ? "bg-background text-foreground shadow-sm font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            After N times
                          </button>
                        </div>
                        {recurrenceEndMode === "date" ? (
                          <Input
                            id="recEndDate"
                            type="date"
                            value={recurrenceEndDate}
                            min={format(selectedDate, "yyyy-MM-dd")}
                            onChange={e => setRecurrenceEndDate(e.target.value)}
                            className="h-8 text-sm"
                          />
                        ) : (
                          <div className="flex items-center gap-2">
                            <Input
                              id="recCount"
                              type="number"
                              min="1"
                              max="104"
                              value={recurrenceCount}
                              onChange={e => setRecurrenceCount(e.target.value)}
                              className="h-8 text-sm w-20"
                            />
                            <span className="text-xs text-muted-foreground">occurrence{parseInt(recurrenceCount, 10) !== 1 ? "s" : ""}</span>
                          </div>
                        )}
                      </div>

                      {occurrences.length > 0 && (
                        <div className="border rounded-md overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setOccurrencesOpen(o => !o)}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium bg-primary/5 hover:bg-primary/10 transition-colors"
                          >
                            <span className="text-primary">
                              {occurrences.length}{occurrencesCapped ? "+" : ""} occurrence{occurrences.length !== 1 ? "s" : ""}: {format(occurrences[0], "MMM d")}
                              {occurrences.length > 1 ? ` – ${format(occurrences[occurrences.length - 1], "MMM d, yyyy")}` : `, ${format(occurrences[0], "yyyy")}`}
                            </span>
                            {occurrencesOpen ? <ChevronUp className="h-3.5 w-3.5 text-primary" /> : <ChevronDown className="h-3.5 w-3.5 text-primary" />}
                          </button>

                          {/* Availability check progress */}
                          {availabilityChecksInProgress && (
                            <div className="px-3 py-2 text-xs text-muted-foreground bg-muted/40 border-b flex items-center gap-1.5">
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary/70" />
                              <span>
                                Checking availability… {checkedCount} of {occurrences.length}
                              </span>
                            </div>
                          )}

                          {/* Conflict summary banner */}
                          {startTime && endTime && checkedCount > 0 && conflictCount > 0 && (
                            <div className="px-3 py-2 text-xs text-amber-700 bg-amber-50 border-b border-amber-100 space-y-2">
                              <div className="flex items-start gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-500" />
                                <span>
                                  {conflictCount} of {occurrences.length} date{occurrences.length !== 1 ? "s" : ""} may be unavailable.
                                </span>
                              </div>
                              <div className="flex items-center gap-2 pl-5">
                                <Checkbox
                                  id="skipConflicts"
                                  checked={skipConflicts}
                                  onCheckedChange={v => setSkipConflicts(!!v)}
                                />
                                <Label
                                  htmlFor="skipConflicts"
                                  className="cursor-pointer text-xs font-medium text-amber-800"
                                >
                                  Skip conflicting dates ({occurrences.length - conflictCount} will be booked)
                                </Label>
                              </div>
                            </div>
                          )}
                          {startTime && endTime && checkedCount > 0 && conflictCount === 0 && (
                            <div className="px-3 py-2 text-xs text-green-700 bg-green-50 border-b border-green-100 flex items-center gap-1.5">
                              <Check className="h-3.5 w-3.5 shrink-0 text-green-500" />
                              All {occurrences.length} date{occurrences.length !== 1 ? "s" : ""} appear available.
                            </div>
                          )}

                          {occurrencesOpen && (
                            <div className="max-h-36 overflow-y-auto divide-y divide-border/50">
                              {occurrences.map((d, i) => {
                                const dateStr = occurrenceDateStrings[i];
                                const isConflict = conflictingDates.has(dateStr);
                                const dayConflicts =
                                  isConflict && startTimeUTC && endTimeUTC
                                    ? (occurrenceAvailabilityQueries[i]?.data?.conflicts ?? []).filter(c => {
                                        const occStart = new Date(`${dateStr}T${startTimeUTC}Z`);
                                        const occEnd = new Date(`${dateStr}T${endTimeUTC}Z`);
                                        const cStart = new Date(c.start);
                                        const cEnd = new Date(c.end);
                                        return cStart < occEnd && cEnd > occStart;
                                      })
                                    : [];
                                const row = (
                                  <div
                                    className={`px-3 py-1.5 text-xs flex items-center gap-2 w-full ${isConflict ? "bg-amber-50/60 text-amber-800 hover:bg-amber-100/60 cursor-pointer" : "text-muted-foreground"}`}
                                  >
                                    <span className="w-5 text-right font-mono text-primary/60">{i + 1}.</span>
                                    <span className={isConflict ? "line-through decoration-amber-400" : ""}>
                                      {format(d, "EEE, MMM d, yyyy")}
                                    </span>
                                    {isConflict && (
                                      <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0 ml-auto" aria-label="Conflict with existing booking" />
                                    )}
                                  </div>
                                );
                                if (!isConflict) {
                                  return <div key={i}>{row}</div>;
                                }
                                return (
                                  <Popover key={i}>
                                    <PopoverTrigger asChild>
                                      <button type="button" className="w-full text-left">{row}</button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                      side="left"
                                      align="start"
                                      className="w-72 p-3 text-xs"
                                    >
                                      <div className="font-medium text-amber-800 flex items-center gap-1.5 mb-2">
                                        <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                                        Conflicts on {format(d, "EEE, MMM d")}
                                      </div>
                                      {dayConflicts.length === 0 ? (
                                        <p className="text-muted-foreground">
                                          This slot is unavailable. Details aren't available for this booking.
                                        </p>
                                      ) : (
                                        <ul className="space-y-2">
                                          {dayConflicts.map((c, ci) => (
                                            <li key={ci} className="border-l-2 border-amber-300 pl-2">
                                              <div className="font-medium text-foreground truncate" title={c.title}>
                                                {c.title}
                                              </div>
                                              <div className="text-muted-foreground">
                                                {format(new Date(c.start), "h:mm a")} – {format(new Date(c.end), "h:mm a")}
                                              </div>
                                            </li>
                                          ))}
                                        </ul>
                                      )}
                                    </PopoverContent>
                                  </Popover>
                                );
                              })}
                            </div>
                          )}
                          {occurrencesCapped && (
                            <div className="px-3 py-2 text-xs text-amber-600 bg-amber-50 border-t border-amber-100 flex items-start gap-1.5">
                              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-500" />
                              Series limited to {MAX_OCCURRENCES} occurrences. Shorten the end date to include all dates.
                            </div>
                          )}
                        </div>
                      )}

                      {enableRecurrence && recurrenceEndDate && occurrences.length === 0 && (
                        <p className="text-xs text-muted-foreground text-center py-1">
                          No occurrences match the selected options.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Additional rooms */}
                {otherRooms.length > 0 && (
                  <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                    <div className="flex items-center gap-1.5">
                      <PlusCircle className="h-3.5 w-3.5 text-primary" />
                      <Label className="font-medium">Additional rooms</Label>
                    </div>
                    <p className="text-xs text-muted-foreground -mt-1">Book extra rooms for the same time slot.</p>
                    <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                      {otherRooms.map(r => (
                        <div key={r.id} className="flex items-center gap-2">
                          <Checkbox
                            id={`room-${r.id}`}
                            checked={additionalRoomIds.includes(r.id)}
                            onCheckedChange={() => toggleAdditionalRoom(r.id)}
                          />
                          <Label htmlFor={`room-${r.id}`} className="cursor-pointer text-sm leading-tight">
                            {r.displayName}
                            <span className="ml-1.5 text-xs text-muted-foreground">{r.capacity} seats</span>
                          </Label>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
              <CardFooter className="bg-muted/30 border-t pt-4 flex-col gap-2 items-stretch">
                {(enableRecurrence || additionalRoomIds.length > 0) && (
                  <div className="text-xs text-muted-foreground bg-primary/5 border border-primary/10 rounded p-2 flex gap-1.5">
                    <Info className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                    <span>
                      {enableRecurrence && additionalRoomIds.length > 0
                        ? `Recurring series will be created for ${1 + additionalRoomIds.length} rooms.`
                        : enableRecurrence
                        ? "Multiple bookings will be created for this series."
                        : `Booking will be created for ${1 + additionalRoomIds.length} rooms.`}
                    </span>
                  </div>
                )}
                <Button 
                  type="submit" 
                  className="w-full font-medium" 
                  disabled={!startTime || !endTime || createBooking.isPending || !room.active}
                >
                  {createBooking.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {enableRecurrence && occurrences.length > 0
                    ? `Confirm ${occurrences.length} Booking${occurrences.length !== 1 ? "s" : ""}`
                    : "Confirm Booking"}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}
