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
  useListEquipmentItems,
  useListRefreshmentItems,
  getRoomAvailability,
  getGetRoomQueryKey,
  getGetRoomAvailabilityQueryKey,
  getGetRoomStatsQueryKey,
  getListRoomsQueryKey,
  getListEquipmentItemsQueryKey,
  getListRefreshmentItemsQueryKey,
} from "@workspace/api-client-react";
import type { AttendeeInput } from "@workspace/api-client-react";
import { AttendeePicker } from "@/components/AttendeePicker";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Users, Building, Layers, ArrowLeft, Calendar as CalendarIcon, Clock, Check, Info, Loader2, Repeat, PlusCircle, ChevronDown, ChevronUp, AlertTriangle, X, Coffee, Projector } from "lucide-react";
import { format, parseISO, addDays, getDay } from "date-fns";
import { formatET } from "@/lib/datetime";
import { WeekAvailability } from "@/components/WeekAvailability";
import { toast } from "sonner";
import { useQueryClient, useQueries } from "@tanstack/react-query";


function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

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

  // Booking questions state
  const [needsBeverageFoodTables, setNeedsBeverageFoodTables] = useState(false);
  const [beverageFoodTables, setBeverageFoodTables] = useState("1");
  const [selectedEquipment, setSelectedEquipment] = useState<string[]>([]);
  const [refreshmentQtys, setRefreshmentQtys] = useState<Record<string, number>>({});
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
  const { data: equipmentCatalog } = useListEquipmentItems({
    query: { enabled: !!user, queryKey: getListEquipmentItemsQueryKey() }
  });
  const { data: refreshmentCatalog } = useListRefreshmentItems({
    query: { enabled: !!user, queryKey: getListRefreshmentItemsQueryKey() }
  });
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

  // Capacity is driven by the selected setup shape (configurable in admin), not
  // the Microsoft-synced room capacity. Falls back to room.capacity when no
  // shape is picked yet or the shape has no configured capacity.
  const selectedShape = (setupCatalog ?? []).find(s => s.value === setupConfig);
  const shapeCapacity = selectedShape?.capacity ?? null;
  const effectiveCapacity = shapeCapacity ?? room?.capacity ?? 0;

  const refreshmentTotalCents = (refreshmentCatalog ?? []).reduce((sum, item) => {
    const qty = refreshmentQtys[item.name] ?? 0;
    return sum + qty * item.unitPriceCents;
  }, 0);

  const createBooking = useCreateBooking();

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startTime || !endTime) {
      toast.error("Please select a start and end time.");
      return;
    }

    const seats = parseInt(seatsNeeded, 10);
    if (shapeCapacity !== null && !isNaN(seats) && seats > shapeCapacity) {
      toast.error(`The ${selectedShape?.label ?? "selected"} setup holds up to ${shapeCapacity} seats.`);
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
          beverageFoodTables: needsBeverageFoodTables ? Math.max(1, parseInt(beverageFoodTables, 10) || 1) : 0,
          equipment: selectedEquipment.length > 0 ? selectedEquipment : undefined,
          refreshments: (() => {
            const items = (refreshmentCatalog ?? [])
              .filter(item => (refreshmentQtys[item.name] ?? 0) > 0)
              .map(item => ({ name: item.name, quantity: refreshmentQtys[item.name] }));
            return items.length > 0 ? items : undefined;
          })(),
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
                <CalendarIcon className="h-5 w-5 text-primary" /> Schedule
              </CardTitle>
              <CardDescription>Click any free slot to set the start of your meeting. The default is 30 minutes — adjust the length below.</CardDescription>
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

          <Card className={startTime ? "border-primary/30 shadow-sm" : "border-border/50"}>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Clock className="h-5 w-5 text-primary" /> When
              </CardTitle>
              <CardDescription>
                {startTime
                  ? "Pick how long the meeting should run, or fine-tune the start and end times."
                  : "Pick a slot in the schedule above to begin."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {startTime ? (
                <WhenPanel
                  roomId={roomId}
                  enabled={!!user}
                  startTime={startTime}
                  endTime={endTime}
                  fallbackSlots={availability?.slots}
                  availabilityLoading={availabilityLoading}
                  onChangeStart={(iso, defaultEnd) => {
                    setStartTime(iso);
                    setEndTime(defaultEnd);
                  }}
                  onChangeEnd={(iso) => setEndTime(iso)}
                  onClear={() => {
                    setStartTime(null);
                    setEndTime(null);
                  }}
                />
              ) : (
                <div className="text-center py-10 bg-muted/30 rounded-md border border-dashed">
                  <Clock className="h-6 w-6 text-muted-foreground/50 mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">No time selected yet.</p>
                  <p className="text-xs text-muted-foreground/80 mt-1">Click any green slot in the schedule above.</p>
                </div>
              )}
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
                    max={effectiveCapacity || undefined}
                    placeholder={effectiveCapacity ? `Max ${effectiveCapacity}` : "Select a setup first"}
                    value={seatsNeeded} 
                    onChange={e => setSeatsNeeded(e.target.value)} 
                    required 
                  />
                  {shapeCapacity !== null && (
                    <p className={`text-xs ${seatsNeeded && parseInt(seatsNeeded, 10) > shapeCapacity ? "text-destructive" : "text-muted-foreground"}`}>
                      {selectedShape?.label} setup holds up to {shapeCapacity} seats.
                    </p>
                  )}
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="setup">Room Setup *</Label>
                  <Select value={setupConfig} onValueChange={setSetupConfig} required>
                    <SelectTrigger id="setup">
                      <SelectValue placeholder="Select layout" />
                    </SelectTrigger>
                    <SelectContent>
                      {room.setupOptions
                        .map(opt => ({ opt, match: (setupCatalog ?? []).find(o => o.value === opt) }))
                        .filter(({ match }) => Boolean(match))
                        .map(({ opt, match }) => (
                          <SelectItem key={opt} value={opt}>
                            <span className="flex items-center justify-between gap-3 w-full">
                              <span>{match!.label}</span>
                              <span className="text-xs text-muted-foreground">{match!.capacity} seats</span>
                            </span>
                          </SelectItem>
                        ))}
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

                {/* Beverage / food tables */}
                <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="beverageFoodTables"
                      checked={needsBeverageFoodTables}
                      onCheckedChange={v => setNeedsBeverageFoodTables(!!v)}
                    />
                    <Label htmlFor="beverageFoodTables" className="flex items-center gap-1.5 cursor-pointer font-medium">
                      <Coffee className="h-3.5 w-3.5 text-primary" /> Tables for beverages &amp; food
                    </Label>
                  </div>
                  {needsBeverageFoodTables && (
                    <div className="flex items-center gap-2 pt-1">
                      <Label htmlFor="bevTableCount" className="text-xs text-muted-foreground">How many tables?</Label>
                      <Input
                        id="bevTableCount"
                        type="number"
                        min="1"
                        value={beverageFoodTables}
                        onChange={e => setBeverageFoodTables(e.target.value)}
                        className="h-8 w-20 text-sm"
                      />
                    </div>
                  )}
                </div>

                {/* Equipment */}
                {(equipmentCatalog ?? []).length > 0 && (
                  <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                    <div className="flex items-center gap-1.5">
                      <Projector className="h-3.5 w-3.5 text-primary" />
                      <Label className="font-medium">Equipment</Label>
                    </div>
                    <p className="text-xs text-muted-foreground -mt-1">Select any equipment you need.</p>
                    <div className="space-y-2">
                      {(equipmentCatalog ?? []).map(item => (
                        <div key={item.id} className="flex items-center gap-2">
                          <Checkbox
                            id={`equip-${item.id}`}
                            checked={selectedEquipment.includes(item.name)}
                            onCheckedChange={() =>
                              setSelectedEquipment(prev =>
                                prev.includes(item.name)
                                  ? prev.filter(n => n !== item.name)
                                  : [...prev, item.name]
                              )
                            }
                          />
                          <Label htmlFor={`equip-${item.id}`} className="cursor-pointer text-sm leading-tight">
                            {item.name}
                          </Label>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Refreshments */}
                {(refreshmentCatalog ?? []).length > 0 && (
                  <div className="border rounded-md p-3 space-y-3 bg-muted/20">
                    <div className="flex items-center gap-1.5">
                      <Coffee className="h-3.5 w-3.5 text-primary" />
                      <Label className="font-medium">Refreshments</Label>
                    </div>
                    <p className="text-xs text-muted-foreground -mt-1">Set a quantity for any items you'd like.</p>
                    <div className="space-y-2">
                      {(refreshmentCatalog ?? []).map(item => {
                        const qty = refreshmentQtys[item.name] ?? 0;
                        return (
                          <div key={item.id} className="flex items-center gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm leading-tight truncate">{item.name}</p>
                              <p className="text-xs text-muted-foreground">{formatCents(item.unitPriceCents)} each</p>
                            </div>
                            <Input
                              type="number"
                              min="0"
                              value={qty === 0 ? "" : String(qty)}
                              placeholder="0"
                              onChange={e => {
                                const n = Math.max(0, parseInt(e.target.value, 10) || 0);
                                setRefreshmentQtys(prev => ({ ...prev, [item.name]: n }));
                              }}
                              className="h-8 w-20 text-sm"
                            />
                          </div>
                        );
                      })}
                    </div>
                    {refreshmentTotalCents > 0 && (
                      <div className="flex items-center justify-between pt-2 border-t text-sm font-medium">
                        <span>Estimated total</span>
                        <span className="text-primary">{formatCents(refreshmentTotalCents)}</span>
                      </div>
                    )}
                  </div>
                )}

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

// ---------------------------------------------------------------------------
// WhenPanel — Outlook-style start / end / duration controls for a single day.
// ---------------------------------------------------------------------------

type WhenSlot = { start: string; end: string; available: boolean };

function addMinutesISO(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

function minutesBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000);
}

function formatDurationLabel(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return h === 1 ? "1 hr" : `${h} hr`;
  return `${h} hr ${m} min`;
}

function WhenPanel({
  roomId,
  enabled,
  startTime,
  endTime,
  fallbackSlots,
  availabilityLoading,
  onChangeStart,
  onChangeEnd,
  onClear,
}: {
  roomId: number;
  enabled: boolean;
  startTime: string;
  endTime: string | null;
  fallbackSlots: WhenSlot[] | undefined;
  availabilityLoading: boolean;
  onChangeStart: (iso: string, defaultEnd: string) => void;
  onChangeEnd: (iso: string) => void;
  onClear: () => void;
}) {
  // Always fetch availability for the start's actual day so the picker matches
  // the chosen slot even after week navigation.
  const startYmd = formatET(startTime, "yyyy-MM-dd");
  const fallbackYmd = fallbackSlots && fallbackSlots[0] ? formatET(fallbackSlots[0].start, "yyyy-MM-dd") : null;
  const { data: dayAvail } = useGetRoomAvailability(
    { roomId, date: startYmd },
    {
      query: {
        enabled: enabled && !!roomId,
        queryKey: getGetRoomAvailabilityQueryKey({ roomId, date: startYmd }),
        staleTime: 60 * 1000,
      },
    },
  );

  const slots: WhenSlot[] =
    dayAvail?.slots ?? (fallbackYmd === startYmd ? (fallbackSlots ?? []) : []);

  const slotMinutes =
    slots.length > 0 ? minutesBetween(slots[0].start, slots[0].end) : 30;

  const startIdx = slots.findIndex(s => s.start === startTime);

  // Maximum contiguous-available minutes starting from the chosen start.
  let maxMinutes = 0;
  if (startIdx >= 0) {
    for (let i = startIdx; i < slots.length; i++) {
      if (!slots[i].available) break;
      if (i > startIdx && slots[i].start !== slots[i - 1].end) break;
      maxMinutes += minutesBetween(slots[i].start, slots[i].end);
    }
  }

  // Available start-time options for the day.
  const startOptions = slots.filter(s => s.available);

  // Valid end-time options walking contiguous availability from the start.
  const endOptions: { value: string; mins: number }[] = [];
  if (startIdx >= 0) {
    for (let i = startIdx; i < slots.length; i++) {
      if (!slots[i].available) break;
      if (i > startIdx && slots[i].start !== slots[i - 1].end) break;
      endOptions.push({
        value: slots[i].end,
        mins: minutesBetween(startTime, slots[i].end),
      });
    }
  }

  const currentMinutes =
    endTime && new Date(endTime) > new Date(startTime)
      ? minutesBetween(startTime, endTime)
      : null;

  // Duration chips — keep to multiples of the slot length so they always
  // snap to real slot boundaries.
  const RAW_DURATIONS = [30, 60, 90, 120, 180];
  const chipDurations = RAW_DURATIONS.filter(d => d % slotMinutes === 0);

  const applyDuration = (mins: number) => {
    onChangeEnd(addMinutesISO(startTime, mins));
  };

  const handleStartChange = (iso: string) => {
    // Preserve the user's current duration if it still fits at the new start;
    // otherwise fall back to one slot length, but never exceed what's
    // contiguously available from the new start.
    const desiredMins = currentMinutes ?? slotMinutes;
    const newIdx = slots.findIndex(s => s.start === iso);
    let availableFromNew = 0;
    if (newIdx >= 0) {
      for (let i = newIdx; i < slots.length; i++) {
        if (!slots[i].available) break;
        if (i > newIdx && slots[i].start !== slots[i - 1].end) break;
        availableFromNew += minutesBetween(slots[i].start, slots[i].end);
      }
    }
    const targetMins =
      availableFromNew <= 0
        ? slotMinutes
        : Math.min(Math.max(desiredMins, slotMinutes), availableFromNew);
    onChangeStart(iso, addMinutesISO(iso, targetMins));
  };

  return (
    <div className="space-y-5">
      {/* Date heading */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider">Date</p>
          <p className="text-base font-semibold mt-0.5">
            {formatET(startTime, "EEEE, MMM d, yyyy")}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClear}
          className="h-8 text-muted-foreground hover:text-foreground"
        >
          <X className="h-3.5 w-3.5 mr-1" /> Clear
        </Button>
      </div>

      {/* Start + End pickers */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="when-start" className="text-xs">Start</Label>
          <Select value={startTime} onValueChange={handleStartChange}>
            <SelectTrigger id="when-start" className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {startOptions.length === 0 && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  No times available
                </div>
              )}
              {startOptions.map(s => (
                <SelectItem key={s.start} value={s.start}>
                  {formatET(s.start, "h:mm a")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="when-end" className="text-xs">End</Label>
          <Select
            value={endTime ?? ""}
            onValueChange={onChangeEnd}
            disabled={endOptions.length === 0}
          >
            <SelectTrigger id="when-end" className="h-10">
              <SelectValue placeholder="Pick end time" />
            </SelectTrigger>
            <SelectContent>
              {endOptions.map(o => (
                <SelectItem key={o.value} value={o.value}>
                  {formatET(o.value, "h:mm a")}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {formatDurationLabel(o.mins)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Quick duration chips */}
      <div className="space-y-1.5">
        <Label className="text-xs">Duration</Label>
        <div className="flex flex-wrap gap-1.5">
          {chipDurations.map(d => {
            const valid = d <= maxMinutes;
            const active = currentMinutes === d;
            return (
              <button
                key={d}
                type="button"
                disabled={!valid}
                onClick={() => applyDuration(d)}
                className={`text-xs px-3 py-1.5 rounded-md border transition-colors font-medium ${
                  !valid
                    ? "opacity-40 cursor-not-allowed bg-muted text-muted-foreground border-border"
                    : active
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-card border-border hover:bg-primary/5 hover:border-primary/40"
                }`}
                title={
                  !valid
                    ? "Doesn't fit — another booking starts before this time"
                    : `Set duration to ${formatDurationLabel(d)}`
                }
              >
                {formatDurationLabel(d)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary bar */}
      {endTime && currentMinutes !== null ? (
        <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2.5 flex items-center gap-2.5">
          <Check className="h-4 w-4 text-primary shrink-0" />
          <p className="text-sm">
            <span className="font-semibold">
              {formatET(startTime, "h:mm a")} – {formatET(endTime, "h:mm a")} ET
            </span>
            <span className="text-muted-foreground ml-2">
              · {formatDurationLabel(currentMinutes)}
            </span>
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {availabilityLoading
            ? "Loading availability…"
            : "Pick an end time or a duration to finish your selection."}
        </p>
      )}
    </div>
  );
}
