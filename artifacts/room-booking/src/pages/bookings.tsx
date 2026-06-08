import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useListBookings, useCancelBooking, useCancelBookingSeries, useUpdateBooking, useUpdateBookingSeries, useListSetupConfigs, getListBookingsQueryKey, getListAdminBookingsQueryKey, getGetAdminDashboardQueryKey, getListUpcomingBookingsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar, Clock, MapPin, Loader2, XCircle, Repeat, Pencil } from "lucide-react";
import { formatET } from "@/lib/datetime";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Booking, AttendeeInput } from "@workspace/api-client-react";
import { AttendeePicker, AttendeeList } from "@/components/AttendeePicker";

type EditForm = {
  title: string;
  seatsNeeded: number;
  setupConfig: string;
  notes: string;
  attendees: AttendeeInput[];
};

type EndConditionMode = "none" | "extend" | "endDate";
type RecurrenceType = "daily" | "weekly" | "custom";
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const formatCents = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default function Bookings() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();

  const { data: bookings, isLoading: bookingsLoading } = useListBookings({
    query: {
      queryKey: getListBookingsQueryKey(),
      enabled: !!user,
    },
  });

  const cancelMutation = useCancelBooking();
  const cancelSeriesMutation = useCancelBookingSeries();
  const updateMutation = useUpdateBooking();
  const updateSeriesMutation = useUpdateBookingSeries();

  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({ title: "", seatsNeeded: 1, setupConfig: "boardroom", notes: "", attendees: [] });
  const [editSeries, setEditSeries] = useState(false);
  const [showSeriesChoice, setShowSeriesChoice] = useState(false);
  const [pendingEditBooking, setPendingEditBooking] = useState<Booking | null>(null);
  const [endConditionMode, setEndConditionMode] = useState<EndConditionMode>("none");
  const [extendCount, setExtendCount] = useState<number>(1);
  const [newEndDate, setNewEndDate] = useState<string>("");
  const [changeCadence, setChangeCadence] = useState(false);
  const [cadenceType, setCadenceType] = useState<RecurrenceType>("weekly");
  const [cadenceDays, setCadenceDays] = useState<number[]>([]);

  useEffect(() => {
    if (!authLoading && !user) {
      setLocation("/login");
    }
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user) return null;

  const invalidateBookingViews = () => {
    // Cancellation touches the personal list, the upcoming home-page widget,
    // and both admin views. Invalidate them together so a cancel made on this
    // page is immediately reflected if the user navigates elsewhere without
    // a full reload.
    queryClient.invalidateQueries({ queryKey: getListBookingsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListUpcomingBookingsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListAdminBookingsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() });
  };

  const handleCancel = async (id: number) => {
    try {
      await cancelMutation.mutateAsync({ id });
      toast.success("Booking cancelled successfully");
      invalidateBookingViews();
    } catch {
      toast.error("Failed to cancel booking");
    }
  };

  const handleCancelSeries = async (id: number) => {
    try {
      await cancelSeriesMutation.mutateAsync({ id });
      toast.success("Recurring series cancelled", { description: "All future occurrences have been removed." });
      invalidateBookingViews();
    } catch {
      toast.error("Failed to cancel series");
    }
  };

  const openEdit = (booking: Booking) => {
    if (booking.recurringGroupId) {
      setPendingEditBooking(booking);
      setShowSeriesChoice(true);
    } else {
      startEdit(booking, false);
    }
  };

  const startEdit = (booking: Booking, series: boolean) => {
    setEditingBooking(booking);
    setEditSeries(series);
    setEditForm({
      title: booking.title,
      seatsNeeded: booking.seatsNeeded,
      setupConfig: booking.setupConfig,
      notes: booking.notes ?? "",
      attendees: (booking.attendees ?? []).map((a) => ({
        email: a.email,
        displayName: a.displayName ?? undefined,
        type: a.type,
      })),
    });
    setEndConditionMode("none");
    setExtendCount(1);
    setChangeCadence(false);
    // Default end date input to the latest known occurrence date in the series
    if (series && booking.recurringGroupId && bookings) {
      const seriesOccs = bookings.filter(
        b => b.recurringGroupId === booking.recurringGroupId && b.status === "confirmed",
      );
      const latest = seriesOccs.reduce<string | null>(
        (acc, b) => (!acc || b.startAt > acc ? b.startAt : acc),
        null,
      );
      setNewEndDate(latest ? latest.slice(0, 10) : "");

      // Seed cadence editor from the unique weekdays in the existing series.
      const weekdays = new Set<number>();
      for (const occ of seriesOccs) weekdays.add(new Date(occ.startAt).getDay());
      const sortedDays = [...weekdays].sort((a, b) => a - b);
      setCadenceDays(sortedDays);
      if (sortedDays.length >= 6) setCadenceType("daily");
      else if (sortedDays.length === 1) setCadenceType("weekly");
      else setCadenceType("custom");
    } else {
      setNewEndDate("");
      setCadenceDays([]);
      setCadenceType("weekly");
    }
  };

  const handleSaveEdit = async () => {
    if (!editingBooking) return;
    const data: {
      title: string;
      seatsNeeded: number;
      setupConfig: string;
      notes: string | null;
      attendees?: AttendeeInput[];
      extendOccurrences?: number;
      newEndDate?: string;
      recurrence?: { type: RecurrenceType; daysOfWeek?: number[] };
    } = {
      title: editForm.title,
      seatsNeeded: editForm.seatsNeeded,
      setupConfig: editForm.setupConfig,
      notes: editForm.notes || null,
      attendees: editForm.attendees,
    };
    if (editSeries) {
      if (endConditionMode === "extend") {
        if (!extendCount || extendCount < 1) {
          toast.error("Enter how many occurrences to add");
          return;
        }
        data.extendOccurrences = extendCount;
      } else if (endConditionMode === "endDate") {
        if (!newEndDate) {
          toast.error("Pick a new end date for the series");
          return;
        }
        data.newEndDate = newEndDate;
      }
      if (changeCadence) {
        if (cadenceType === "custom" && cadenceDays.length === 0) {
          toast.error("Pick at least one weekday for the custom recurrence");
          return;
        }
        data.recurrence = {
          type: cadenceType,
          ...(cadenceType === "custom" ? { daysOfWeek: [...cadenceDays].sort((a, b) => a - b) } : {}),
        };
      }
    }
    try {
      if (editSeries) {
        await updateSeriesMutation.mutateAsync({ id: editingBooking.id, data });
        const suffix =
          endConditionMode === "extend"
            ? ` ${extendCount} occurrence${extendCount === 1 ? "" : "s"} added.`
            : endConditionMode === "endDate"
              ? " Series end updated."
              : " All future occurrences have been updated.";
        toast.success("Series updated", { description: suffix.trim() });
      } else {
        await updateMutation.mutateAsync({ id: editingBooking.id, data });
        toast.success("Booking updated");
      }
      queryClient.invalidateQueries({ queryKey: getListBookingsQueryKey() });
      setEditingBooking(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update booking";
      toast.error(msg);
    }
  };

  const { data: setupOptionsData } = useListSetupConfigs();
  const setupOptions = setupOptionsData ?? [];

  const upcomingBookings = bookings?.filter(b => b.status === "confirmed" && new Date(b.endAt) > new Date()) || [];
  const pastBookings = bookings?.filter(b => b.status === "cancelled" || new Date(b.endAt) <= new Date()) || [];

  const isSaving = updateMutation.isPending || updateSeriesMutation.isPending;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">My Bookings</h1>
        <p className="text-muted-foreground mt-1">Manage your upcoming reservations and view history.</p>
      </div>

      <div className="space-y-6">
        <h2 className="text-xl font-semibold border-b pb-2">Upcoming</h2>

        {bookingsLoading ? (
          <div className="space-y-4">
            {[1, 2].map(i => <div key={i} className="h-32 bg-muted animate-pulse rounded-lg" />)}
          </div>
        ) : upcomingBookings.length === 0 ? (
          <div className="text-center py-12 border rounded-xl border-dashed bg-card/50">
            <Calendar className="h-10 w-10 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium">No upcoming bookings</h3>
            <p className="text-muted-foreground mt-1 mb-4">You have no spaces reserved for the future.</p>
            <Button onClick={() => setLocation("/")}>Browse Spaces</Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {upcomingBookings.map((booking, i) => (
              <Card key={booking.id} className="animate-in slide-in-from-right-4 fill-mode-both" style={{ animationDelay: `${i * 50}ms` }}>
                <CardHeader className="pb-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        {booking.title}
                        {booking.recurringGroupId && (
                          <Repeat className="h-3.5 w-3.5 text-primary shrink-0" aria-label="Part of a recurring series" />
                        )}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1 mt-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {booking.roomName}
                      </CardDescription>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant="default" className="bg-primary/10 text-primary hover:bg-primary/20 border-primary/20">Confirmed</Badge>
                      {booking.recurringGroupId && (
                        <Badge variant="outline" className="text-xs border-primary/30 text-primary/80">
                          <Repeat className="h-3 w-3 mr-1" /> Recurring
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 text-sm text-muted-foreground mb-4">
                    <div className="flex items-center gap-2 text-foreground font-medium">
                      <Calendar className="h-4 w-4 text-primary" />
                      {formatET(booking.startAt, "EEEE, MMMM d, yyyy")}
                    </div>
                    <div className="flex items-center gap-2 pl-6">
                      <Clock className="h-4 w-4" />
                      {formatET(booking.startAt, "h:mm a")} - {formatET(booking.endAt, "h:mm a")} ET
                    </div>
                    <div className="pl-6 pt-1 text-xs">
                      Setup: <span className="capitalize">{booking.setupConfig.replace("-", " ")}</span> • {booking.seatsNeeded} seats
                    </div>
                    {(booking.beverageFoodTables ?? 0) > 0 && (
                      <div className="pl-6 text-xs">
                        Beverage/food tables: {booking.beverageFoodTables}
                      </div>
                    )}
                    {booking.equipment && booking.equipment.length > 0 && (
                      <div className="pl-6 text-xs">
                        Equipment: {booking.equipment.join(", ")}
                      </div>
                    )}
                    {booking.refreshments && booking.refreshments.length > 0 && (
                      <div className="pl-6 text-xs">
                        Refreshments: {booking.refreshments.map(r => `${r.name} ×${r.quantity}`).join(", ")}
                        {" "}({formatCents(booking.refreshments.reduce((sum, r) => sum + r.unitPriceCents * r.quantity, 0))})
                      </div>
                    )}
                    {booking.attendees && booking.attendees.length > 0 && (
                      <div className="pl-6 pt-1">
                        <AttendeeList attendees={booking.attendees} compact />
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => openEdit(booking)}
                    >
                      <Pencil className="h-4 w-4 mr-2" /> Edit
                    </Button>

                    {booking.recurringGroupId && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive hover:bg-destructive/10">
                            <Repeat className="h-4 w-4 mr-2" /> Cancel Series
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Cancel entire series?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This will cancel <strong>all future occurrences</strong> of this recurring booking for {booking.roomName}. Past bookings are not affected. This cannot be undone.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Keep Series</AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              onClick={() => handleCancelSeries(booking.id)}
                            >
                              Cancel All Future
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive hover:bg-destructive/10">
                          <XCircle className="h-4 w-4 mr-2" /> Cancel
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Cancel booking?</AlertDialogTitle>
                          <AlertDialogDescription>
                            Are you sure you want to cancel your reservation for {booking.roomName} on {formatET(booking.startAt, "MMM d")}?
                            {booking.recurringGroupId && " Only this occurrence will be cancelled — other bookings in the series remain."}
                            {" "}This action cannot be undone.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Keep Booking</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => handleCancel(booking.id)}
                          >
                            Yes, Cancel
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-6 pt-8">
        <h2 className="text-xl font-semibold border-b pb-2">History</h2>

        {bookingsLoading ? null : pastBookings.length === 0 ? (
          <p className="text-muted-foreground text-sm">No past bookings found.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 opacity-75">
            {pastBookings.map(booking => (
              <Card key={booking.id} className="bg-muted/30">
                <CardHeader className="pb-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        {booking.title}
                        {booking.recurringGroupId && <Repeat className="h-3.5 w-3.5 text-muted-foreground" />}
                      </CardTitle>
                      <CardDescription>{booking.roomName}</CardDescription>
                    </div>
                    <Badge variant={booking.status === "cancelled" ? "destructive" : "secondary"}>
                      {booking.status === "cancelled" ? "Cancelled" : "Completed"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground pb-4">
                  <div>{formatET(booking.startAt, "MMM d, yyyy")} • {formatET(booking.startAt, "h:mm a")} - {formatET(booking.endAt, "h:mm a")} ET</div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Series choice dialog */}
      <AlertDialog open={showSeriesChoice} onOpenChange={setShowSeriesChoice}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Edit recurring booking</AlertDialogTitle>
            <AlertDialogDescription>
              This booking is part of a recurring series. Do you want to edit only this occurrence or all future occurrences?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col sm:flex-row gap-2">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => {
                setShowSeriesChoice(false);
                if (pendingEditBooking) startEdit(pendingEditBooking, false);
              }}
            >
              This occurrence only
            </Button>
            <AlertDialogAction
              onClick={() => {
                setShowSeriesChoice(false);
                if (pendingEditBooking) startEdit(pendingEditBooking, true);
              }}
            >
              All future occurrences
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit dialog */}
      <Dialog open={!!editingBooking} onOpenChange={(open) => { if (!open) setEditingBooking(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editSeries ? "Edit series" : "Edit booking"}
            </DialogTitle>
            <DialogDescription>
              {editSeries
                ? "Changes will be applied to all future occurrences in this series."
                : `Editing booking for ${editingBooking?.roomName} on ${editingBooking ? formatET(editingBooking.startAt, "MMM d, yyyy") : ""}.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-title">Title</Label>
              <Input
                id="edit-title"
                value={editForm.title}
                onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))}
                placeholder="Meeting title"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-seats">Seats needed</Label>
              <Input
                id="edit-seats"
                type="number"
                min={1}
                value={editForm.seatsNeeded}
                onChange={e => setEditForm(f => ({ ...f, seatsNeeded: Math.max(1, parseInt(e.target.value) || 1) }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-setup">Setup configuration</Label>
              <Select value={editForm.setupConfig} onValueChange={v => setEditForm(f => ({ ...f, setupConfig: v }))}>
                <SelectTrigger id="edit-setup">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {setupOptions.map(opt => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                  {editForm.setupConfig && !setupOptions.some(o => o.value === editForm.setupConfig) && (
                    <SelectItem value={editForm.setupConfig}>{editForm.setupConfig} (removed)</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-notes">Notes</Label>
              <Textarea
                id="edit-notes"
                value={editForm.notes}
                onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                placeholder="Any additional notes (optional)"
                rows={3}
              />
            </div>

            <AttendeePicker
              value={editForm.attendees}
              onChange={(next) => setEditForm(f => ({ ...f, attendees: next }))}
              organizerEmail={editingBooking?.bookedByEmail ?? user?.email}
              id="edit-attendees"
            />

            {editSeries && (
              <div className="space-y-2 pt-2 border-t">
                <Label>Change recurrence pattern</Label>
                <p className="text-xs text-muted-foreground">
                  Switch how often this series repeats. Future occurrences whose weekday is no longer
                  included will be cancelled, and new occurrences will be added for any newly-included
                  weekdays within the series end date.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    id="edit-change-cadence"
                    type="checkbox"
                    checked={changeCadence}
                    onChange={e => setChangeCadence(e.target.checked)}
                  />
                  <Label htmlFor="edit-change-cadence" className="cursor-pointer">
                    Change the recurrence pattern
                  </Label>
                </div>
                {changeCadence && (
                  <div className="space-y-2 pl-6">
                    <Select value={cadenceType} onValueChange={v => setCadenceType(v as RecurrenceType)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="daily">Daily (every day)</SelectItem>
                        <SelectItem value="weekly">Weekly (same weekday)</SelectItem>
                        <SelectItem value="custom">Custom weekdays</SelectItem>
                      </SelectContent>
                    </Select>
                    {cadenceType === "custom" && (
                      <div className="flex flex-wrap gap-1">
                        {WEEKDAY_LABELS.map((label, day) => {
                          const active = cadenceDays.includes(day);
                          return (
                            <Button
                              key={day}
                              type="button"
                              variant={active ? "default" : "outline"}
                              size="sm"
                              onClick={() => {
                                setCadenceDays(prev =>
                                  prev.includes(day)
                                    ? prev.filter(d => d !== day)
                                    : [...prev, day],
                                );
                              }}
                            >
                              {label}
                            </Button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                <Label className="pt-2 block">Change end of series</Label>
                <p className="text-xs text-muted-foreground">
                  Add more occurrences, or set a new last date. Future occurrences past the new date are cancelled; new ones are added following the same weekday and time pattern.
                </p>
                <Select value={endConditionMode} onValueChange={v => setEndConditionMode(v as EndConditionMode)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Don't change end</SelectItem>
                    <SelectItem value="extend">Add more occurrences</SelectItem>
                    <SelectItem value="endDate">Set a new last date</SelectItem>
                  </SelectContent>
                </Select>

                {endConditionMode === "extend" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-extend-count">Occurrences to add</Label>
                    <Input
                      id="edit-extend-count"
                      type="number"
                      min={1}
                      max={104}
                      value={extendCount}
                      onChange={e => setExtendCount(Math.max(1, Math.min(104, parseInt(e.target.value) || 1)))}
                    />
                  </div>
                )}

                {endConditionMode === "endDate" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-new-end-date">New last date</Label>
                    <Input
                      id="edit-new-end-date"
                      type="date"
                      value={newEndDate}
                      onChange={e => setNewEndDate(e.target.value)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingBooking(null)} disabled={isSaving}>
              Cancel
            </Button>
            <Button onClick={handleSaveEdit} disabled={isSaving || !editForm.title.trim()}>
              {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
