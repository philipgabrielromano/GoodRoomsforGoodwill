import React, { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { formatLocaleET } from "@/lib/datetime";
import {
  useGetAdminDashboard,
  useGetAdminM365Status,
  useListAdminRooms,
  useListAdminContacts,
  useListAdminUsers,
  useApproveAdminUser,
  useRejectAdminUser,
  useRevokeAdminUser,
  usePromoteAdminUser,
  useDemoteAdminUser,
  getListAdminUsersQueryKey,
  type GuestUser,
  useListAdminBookings,
  useListAdminGraphFailures,
  useAcknowledgeAdminGraphFailure,
  useUnacknowledgeAdminGraphFailure,
  getListAdminGraphFailuresQueryKey,
  useListBookingAuditLogs,
  useCancelAdminSeries,
  useCancelBooking,
  useUpdateBooking,
  useUpdateBookingSeries,
  useGetBranding,
  useGetGlobalSettings,
  useUpdateBranding,
  useUpdateGlobalSettings,
  useCreateAdminRoom,
  useUpdateAdminRoom,
  useDeleteAdminRoom,
  useSyncRoomsFromM365,
  useSyncBookingsFromM365,
  type SyncRoomsFromM365Result,
  useListSetupConfigs,
  useListAdminSetupConfigs,
  useCreateSetupConfig,
  useUpdateSetupConfig,
  useDeleteSetupConfig,
  getListSetupConfigsQueryKey,
  getListAdminSetupConfigsQueryKey,
  type SetupConfig,
  useListAdminEquipmentItems,
  useCreateEquipmentItem,
  useUpdateEquipmentItem,
  useDeleteEquipmentItem,
  getListEquipmentItemsQueryKey,
  getListAdminEquipmentItemsQueryKey,
  type EquipmentItem,
  useListAdminRefreshmentItems,
  useCreateRefreshmentItem,
  useUpdateRefreshmentItem,
  useDeleteRefreshmentItem,
  getListRefreshmentItemsQueryKey,
  getListAdminRefreshmentItemsQueryKey,
  type RefreshmentItem,
  useCreateAdminContact,
  useDeleteAdminContact,
  getListAdminRoomsQueryKey,
  getListRoomsQueryKey,
  getListBookingsQueryKey,
  getListAdminContactsQueryKey,
  getGetAdminDashboardQueryKey,
  getListAdminBookingsQueryKey,
  type Room,
  type AdminBooking,
} from "@workspace/api-client-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Loader2, Settings, Users, Building, Paintbrush, Trash2, Pencil, Plus, CalendarDays, RefreshCw, CheckCircle2, XCircle, MinusCircle, Repeat, Upload, ImageOff, AlertTriangle, History, Download, LayoutGrid, ArrowUp, ArrowDown, UserCheck, ShieldOff, UserX, Shield, ShieldCheck, Projector, Coffee } from "lucide-react";
import { toast } from "sonner";
import { expandHexForPicker, hexToHslString, hslStringToHex, isValidHex } from "@/lib/color";

function M365StatusBadge() {
  const { data, isLoading } = useGetAdminM365Status();

  if (isLoading) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-muted text-muted-foreground border border-border">
        <Loader2 className="h-3 w-3 animate-spin" />
        M365 Checking…
      </span>
    );
  }

  if (!data) return null;

  if (data.status === "connected") {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 border border-green-200 dark:border-green-800" title="Microsoft 365 integration is active">
        <CheckCircle2 className="h-3 w-3" />
        M365 Connected
      </span>
    );
  }

  if (data.status === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400 border border-red-200 dark:border-red-800" title={data.message ?? "Microsoft 365 integration error"}>
        <XCircle className="h-3 w-3" />
        M365 Error
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-muted text-muted-foreground border border-border" title="Microsoft 365 credentials are not configured">
      <MinusCircle className="h-3 w-3" />
      M365 Not Configured
    </span>
  );
}

export default function Admin() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!authLoading) {
      if (!user) setLocation("/login");
      else if (!user.isAdmin) setLocation("/");
    }
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user || !user.isAdmin) return null;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Admin Dashboard</h1>
          <p className="text-muted-foreground mt-1">Manage spaces, settings, and platform branding.</p>
        </div>
        <div className="pt-1">
          <M365StatusBadge />
        </div>
      </div>

      <AdminStats />

      <AdminTabs />
    </div>
  );
}

function AdminTabs() {
  const [tab, setTab] = useState("rooms");
  const [focusBookingId, setFocusBookingId] = useState<number | null>(null);

  const openBooking = (bookingId: number) => {
    setFocusBookingId(bookingId);
    setTab("bookings");
  };

  return (
      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <TabsList className="grid w-full grid-cols-5 lg:grid-cols-10 max-w-6xl mb-8">
          <TabsTrigger value="rooms" className="gap-2"><Building className="h-4 w-4" /> Spaces</TabsTrigger>
          <TabsTrigger value="bookings" className="gap-2"><CalendarDays className="h-4 w-4" /> Bookings</TabsTrigger>
          <TabsTrigger value="users" className="gap-2"><Users className="h-4 w-4" /> Users<UsersTabBadge /></TabsTrigger>
          <TabsTrigger value="contacts" className="gap-2"><Users className="h-4 w-4" /> Contacts</TabsTrigger>
          <TabsTrigger value="sync-issues" className="gap-2"><AlertTriangle className="h-4 w-4" /> Sync Issues</TabsTrigger>
          <TabsTrigger value="branding" className="gap-2"><Paintbrush className="h-4 w-4" /> Branding</TabsTrigger>
          <TabsTrigger value="setup-configs" className="gap-2"><LayoutGrid className="h-4 w-4" /> Setup Shapes</TabsTrigger>
          <TabsTrigger value="equipment" className="gap-2"><Projector className="h-4 w-4" /> Equipment</TabsTrigger>
          <TabsTrigger value="refreshments" className="gap-2"><Coffee className="h-4 w-4" /> Refreshments</TabsTrigger>
          <TabsTrigger value="settings" className="gap-2"><Settings className="h-4 w-4" /> Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="rooms" className="animate-in fade-in">
          <RoomsManager />
        </TabsContent>
        <TabsContent value="bookings" className="animate-in fade-in">
          <BookingsManager focusBookingId={focusBookingId} onFocusHandled={() => setFocusBookingId(null)} />
        </TabsContent>
        <TabsContent value="users" className="animate-in fade-in">
          <UsersManager />
        </TabsContent>
        <TabsContent value="contacts" className="animate-in fade-in">
          <ContactsManager />
        </TabsContent>
        <TabsContent value="sync-issues" className="animate-in fade-in">
          <GraphFailuresManager onOpenBooking={openBooking} />
        </TabsContent>
        <TabsContent value="branding" className="animate-in fade-in">
          <BrandingManager />
        </TabsContent>
        <TabsContent value="setup-configs" className="animate-in fade-in">
          <SetupConfigsManager />
        </TabsContent>
        <TabsContent value="equipment" className="animate-in fade-in">
          <EquipmentManager />
        </TabsContent>
        <TabsContent value="refreshments" className="animate-in fade-in">
          <RefreshmentsManager />
        </TabsContent>
        <TabsContent value="settings" className="animate-in fade-in">
          <SettingsManager />
        </TabsContent>
      </Tabs>
  );
}

function AdminStats() {
  const { data: dashboard, isLoading } = useGetAdminDashboard();
  if (isLoading) return <div className="h-24 bg-muted animate-pulse rounded-xl" />;
  if (!dashboard) return null;
  const oneOffUpcoming = (dashboard.upcomingBookings ?? 0) - (dashboard.recurringBookings ?? 0);
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
      {[
        { value: `${dashboard.activeRooms} / ${dashboard.totalRooms}`, label: "Active Spaces" },
        { value: dashboard.bookingsToday, label: "Bookings Today" },
        { value: dashboard.upcomingBookings, label: "Upcoming" },
        { value: oneOffUpcoming >= 0 ? oneOffUpcoming : 0, label: "One-off" },
        { value: dashboard.recurringBookings ?? 0, label: "Recurring" },
        { value: dashboard.totalUsers ?? 0, label: "Total Users" },
      ].map(({ value, label }) => (
        <Card key={label}>
          <CardContent className="pt-6">
            <div className="text-2xl font-bold">{value}</div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">{label}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function useSetupOptionsCatalog() {
  const { data } = useListSetupConfigs();
  return data ?? [];
}

function setupLabelFor(value: string, catalog: SetupConfig[]): string {
  return catalog.find(c => c.value === value)?.label ?? value;
}

type BookingEditForm = {
  title: string;
  seatsNeeded: number;
  setupConfig: string;
  notes: string;
  roomId: number;
  startAt: string;
  endAt: string;
};

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function BookingsManager({ focusBookingId, onFocusHandled }: { focusBookingId: number | null; onFocusHandled: () => void }) {
  const qc = useQueryClient();
  const { data: bookings, isLoading } = useListAdminBookings();
  const { data: rooms } = useListAdminRooms();
  const cancelSeries = useCancelAdminSeries();
  const cancelBooking = useCancelBooking();
  const updateBooking = useUpdateBooking();
  const updateSeries = useUpdateBookingSeries();
  const adminSetupCatalog = useSetupOptionsCatalog();
  const { data: m365Status } = useGetAdminM365Status();
  const syncBookings = useSyncBookingsFromM365();

  const [cancelTarget, setCancelTarget] = useState<{ groupId: string; title: string; count: number } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminBooking | null>(null);
  const [auditTarget, setAuditTarget] = useState<AdminBooking | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "confirmed" | "cancelled">("confirmed");
  const [editingBooking, setEditingBooking] = useState<AdminBooking | null>(null);
  const [editScope, setEditScope] = useState<"single" | "series">("single");
  const [editForm, setEditForm] = useState<BookingEditForm>({
    title: "",
    seatsNeeded: 1,
    setupConfig: "boardroom",
    notes: "",
    roomId: 0,
    startAt: "",
    endAt: "",
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminBookingsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() });
  };

  const handleDeleteBooking = async () => {
    if (!deleteTarget) return;
    try {
      await cancelBooking.mutateAsync({ id: deleteTarget.id });
      toast.success(`Deleted booking "${deleteTarget.title}"`);
      invalidate();
      setDeleteTarget(null);
    } catch (err: unknown) {
      const e = err as { data?: { error?: string }; message?: string };
      toast.error(e.data?.error ?? e.message ?? "Failed to delete booking");
    }
  };

  const handleCancelSeries = async () => {
    if (!cancelTarget) return;
    try {
      await cancelSeries.mutateAsync({ groupId: cancelTarget.groupId });
      toast.success(`Cancelled ${cancelTarget.count} upcoming occurrence${cancelTarget.count !== 1 ? "s" : ""} in series`);
      invalidate();
    } catch {
      toast.error("Failed to cancel series");
    } finally {
      setCancelTarget(null);
    }
  };

  const openEdit = (booking: AdminBooking, scope: "single" | "series") => {
    setEditingBooking(booking);
    setEditScope(scope);
    setEditForm({
      title: booking.title,
      seatsNeeded: booking.seatsNeeded ?? 1,
      setupConfig: booking.setupConfig ?? "boardroom",
      notes: booking.notes ?? "",
      roomId: booking.roomId,
      startAt: toLocalInputValue(booking.startAt),
      endAt: toLocalInputValue(booking.endAt),
    });
  };

  useEffect(() => {
    if (focusBookingId == null || !bookings) return;
    const target = bookings.find(b => b.id === focusBookingId);
    if (target) {
      setStatusFilter("all");
      openEdit(target, "single");
    } else {
      toast.error(`Booking #${focusBookingId} could not be found.`);
    }
    onFocusHandled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusBookingId, bookings]);

  const handleSaveEdit = async () => {
    if (!editingBooking) return;
    const baseData: Record<string, unknown> = {
      title: editForm.title,
      seatsNeeded: editForm.seatsNeeded,
      setupConfig: editForm.setupConfig,
      notes: editForm.notes || null,
    };
    try {
      if (editScope === "series") {
        await updateSeries.mutateAsync({ id: editingBooking.id, data: baseData });
        toast.success("Series updated", { description: "All future occurrences have been updated." });
      } else {
        const data: Record<string, unknown> = { ...baseData };
        if (editForm.roomId !== editingBooking.roomId) data.roomId = editForm.roomId;
        const newStart = new Date(editForm.startAt);
        const newEnd = new Date(editForm.endAt);
        if (Number.isNaN(newStart.getTime()) || Number.isNaN(newEnd.getTime())) {
          toast.error("Please enter valid start and end times.");
          return;
        }
        if (newStart >= newEnd) {
          toast.error("Start time must be before end time.");
          return;
        }
        const startChanged = newStart.toISOString() !== new Date(editingBooking.startAt).toISOString();
        const endChanged = newEnd.toISOString() !== new Date(editingBooking.endAt).toISOString();
        if (startChanged || endChanged) {
          data.startAt = newStart.toISOString();
          data.endAt = newEnd.toISOString();
        }
        await updateBooking.mutateAsync({ id: editingBooking.id, data });
        toast.success("Booking updated");
      }
      invalidate();
      setEditingBooking(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update booking";
      toast.error(message);
    }
  };

  const m365Configured = m365Status?.status !== "not_configured";

  const handleSyncFromM365 = async () => {
    try {
      const result = await syncBookings.mutateAsync();
      const parts: string[] = [];
      if (result.added > 0) parts.push(`${result.added} imported`);
      if (result.updated > 0) parts.push(`${result.updated} updated`);
      if (result.cancelled > 0) parts.push(`${result.cancelled} cancelled`);
      toast.success(
        parts.length > 0 ? `Sync complete: ${parts.join(", ")}.` : "Already in sync — no changes from Outlook/M365.",
        {
          description: result.errors.length > 0
            ? `${result.errors.length} room${result.errors.length !== 1 ? "s" : ""} could not be synced.`
            : `${result.roomsProcessed} room${result.roomsProcessed !== 1 ? "s" : ""} checked.`,
        },
      );
      invalidate();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to sync bookings from Microsoft 365";
      toast.error(message, { duration: 10000 });
    }
  };

  const isSaving = updateBooking.isPending || updateSeries.isPending;

  const filtered = bookings?.filter(b => statusFilter === "all" || b.status === statusFilter) ?? [];

  const recurringCount = bookings?.filter(b => b.recurringGroupId && b.status === "confirmed").length ?? 0;
  const oneOffCount = bookings?.filter(b => !b.recurringGroupId && b.status === "confirmed").length ?? 0;

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1 text-sm py-1 px-3">
            <RefreshCw className="h-3 w-3" /> {recurringCount} recurring
          </Badge>
          <Badge variant="outline" className="gap-1 text-sm py-1 px-3">
            <CalendarDays className="h-3 w-3" /> {oneOffCount} one-off
          </Badge>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleSyncFromM365}
          disabled={!m365Configured || syncBookings.isPending}
          className="gap-2"
          title={
            m365Configured
              ? "Import bookings created directly in Outlook/Microsoft 365 (includes a 30-day backfill)"
              : "Microsoft 365 credentials are not set"
          }
        >
          {syncBookings.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Sync from Outlook
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Filter:</span>
          {(["confirmed", "cancelled", "all"] as const).map(f => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors capitalize ${
                statusFilter === f
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background text-muted-foreground border-border hover:border-primary"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All Bookings</CardTitle>
          <CardDescription>View and manage all bookings. Recurring series are grouped and labeled.</CardDescription>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">No bookings found.</div>
          ) : (
            <div className="border rounded-md overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="px-4 py-3 font-medium">Title</th>
                    <th className="px-4 py-3 font-medium">Room</th>
                    <th className="px-4 py-3 font-medium">Start</th>
                    <th className="px-4 py-3 font-medium">Booked By</th>
                    <th className="px-4 py-3 font-medium">Series</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((booking) => (
                    <tr key={booking.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium max-w-[220px]">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">{booking.title}</span>
                          {booking.source === "m365" && (
                            <Badge variant="outline" className="shrink-0 gap-1 text-[10px] px-1.5 py-0 font-normal text-muted-foreground" title="Imported from Outlook/Microsoft 365">
                              <Download className="h-2.5 w-2.5" /> Outlook
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs font-normal text-muted-foreground capitalize">
                          {booking.setupConfig ? booking.setupConfig.replace(/-/g, " ") : "No setup specified"} • {booking.seatsNeeded} seats
                        </div>
                        {(booking.beverageFoodTables ?? 0) > 0 && (
                          <div className="text-xs font-normal text-muted-foreground">
                            {booking.beverageFoodTables} bev/food table{booking.beverageFoodTables !== 1 ? "s" : ""}
                          </div>
                        )}
                        {booking.equipment && booking.equipment.length > 0 && (
                          <div className="text-xs font-normal text-muted-foreground">
                            Equip: {booking.equipment.join(", ")}
                          </div>
                        )}
                        {booking.refreshments && booking.refreshments.length > 0 && (
                          <div className="text-xs font-normal text-muted-foreground">
                            {booking.refreshments.map(r => `${r.name} ×${r.quantity}`).join(", ")}
                            {" "}(${(booking.refreshments.reduce((sum, r) => sum + r.unitPriceCents * r.quantity, 0) / 100).toFixed(2)})
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">{booking.roomName}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {formatLocaleET(booking.startAt)} ET
                      </td>
                      <td className="px-4 py-3">
                        <div className="leading-tight">
                          <div>{booking.bookedByName}</div>
                          <div className="text-xs text-muted-foreground">{booking.bookedByEmail}</div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {booking.recurringGroupId ? (
                          <div className="flex flex-col gap-0.5">
                            <Badge variant="secondary" className="text-xs w-fit gap-1">
                              <RefreshCw className="h-2.5 w-2.5" />
                              {booking.seriesCount ?? "?"} in series
                            </Badge>
                            <span className="text-xs text-muted-foreground font-mono truncate max-w-[100px]" title={booking.recurringGroupId}>
                              {booking.recurringGroupId.slice(0, 8)}…
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">One-off</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                          booking.status === "confirmed"
                            ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400"
                            : "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"
                        }`}>
                          {booking.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 flex-wrap">
                          {booking.status === "confirmed" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 whitespace-nowrap"
                              onClick={() => openEdit(booking, "single")}
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>
                          )}
                          {booking.recurringGroupId && booking.status === "confirmed" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 whitespace-nowrap"
                              onClick={() => openEdit(booking, "series")}
                            >
                              <Repeat className="h-3.5 w-3.5" /> Edit Series
                            </Button>
                          )}
                          {booking.recurringGroupId && booking.status === "confirmed" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive gap-1 whitespace-nowrap"
                              onClick={() => setCancelTarget({
                                groupId: booking.recurringGroupId!,
                                title: booking.title,
                                count: booking.seriesCount ?? 1,
                              })}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Cancel Series
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive gap-1 whitespace-nowrap"
                            onClick={() => setDeleteTarget(booking)}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1 whitespace-nowrap"
                            onClick={() => setAuditTarget(booking)}
                          >
                            <History className="h-3.5 w-3.5" /> History
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editingBooking} onOpenChange={open => { if (!open) setEditingBooking(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editScope === "series" ? "Edit series" : "Edit booking"}</DialogTitle>
            <DialogDescription>
              {editScope === "series"
                ? `Changes will be applied to all future occurrences in the series "${editingBooking?.title ?? ""}".`
                : `Editing "${editingBooking?.title ?? ""}" in ${editingBooking?.roomName ?? ""}.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="admin-edit-title">Title</Label>
              <Input
                id="admin-edit-title"
                value={editForm.title}
                onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))}
                placeholder="Meeting title"
              />
            </div>

            {editScope === "single" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="admin-edit-room">Room</Label>
                  <Select
                    value={String(editForm.roomId)}
                    onValueChange={v => setEditForm(f => ({ ...f, roomId: parseInt(v, 10) }))}
                  >
                    <SelectTrigger id="admin-edit-room">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(rooms ?? []).map(r => (
                        <SelectItem
                          key={r.id}
                          value={String(r.id)}
                          disabled={!r.active && r.id !== editingBooking?.roomId}
                        >
                          {r.displayName}{!r.active ? " (inactive)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-edit-start">Start</Label>
                    <Input
                      id="admin-edit-start"
                      type="datetime-local"
                      value={editForm.startAt}
                      onChange={e => setEditForm(f => ({ ...f, startAt: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-edit-end">End</Label>
                    <Input
                      id="admin-edit-end"
                      type="datetime-local"
                      value={editForm.endAt}
                      onChange={e => setEditForm(f => ({ ...f, endAt: e.target.value }))}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="admin-edit-seats">Seats needed</Label>
              <Input
                id="admin-edit-seats"
                type="number"
                min={1}
                value={editForm.seatsNeeded}
                onChange={e => setEditForm(f => ({ ...f, seatsNeeded: Math.max(1, parseInt(e.target.value) || 1) }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="admin-edit-setup">Setup configuration</Label>
              <Select value={editForm.setupConfig} onValueChange={v => setEditForm(f => ({ ...f, setupConfig: v }))}>
                <SelectTrigger id="admin-edit-setup">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {adminSetupCatalog.map(opt => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                  {editForm.setupConfig && !adminSetupCatalog.some(o => o.value === editForm.setupConfig) && (
                    <SelectItem value={editForm.setupConfig}>{editForm.setupConfig} (removed)</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="admin-edit-notes">Notes</Label>
              <Textarea
                id="admin-edit-notes"
                value={editForm.notes}
                onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                placeholder="Any additional notes (optional)"
                rows={3}
              />
            </div>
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

      <BookingAuditDialog
        booking={auditTarget}
        onClose={() => setAuditTarget(null)}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove "{deleteTarget?.title}" in {deleteTarget?.roomName} on{" "}
              {deleteTarget ? `${formatLocaleET(deleteTarget.startAt, { dateStyle: "medium", timeStyle: "short" })} ET` : ""} from the system and from the room's Microsoft 365 calendar (if synced).
              The booker will be notified. This cannot be undone.
              {deleteTarget?.recurringGroupId && (
                <span className="block mt-2 text-amber-700 dark:text-amber-400">
                  This is part of a recurring series — only this single occurrence will be deleted. Use "Cancel Series" to remove all future occurrences.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Booking</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); handleDeleteBooking(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={cancelBooking.isPending}
            >
              {cancelBooking.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete Booking"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!cancelTarget} onOpenChange={open => !open && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel entire series?</AlertDialogTitle>
            <AlertDialogDescription>
              This will cancel all {cancelTarget?.count ?? ""} upcoming occurrence{(cancelTarget?.count ?? 0) !== 1 ? "s" : ""} in the series "{cancelTarget?.title}". Past occurrences will remain in the records. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Series</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelSeries}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelSeries.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cancel Series"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const AUDIT_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  seatsNeeded: "Seats",
  setupConfig: "Setup",
  notes: "Notes",
  roomId: "Room",
  startAt: "Start time",
  endAt: "End time",
};

function formatAuditValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "startAt" || field === "endAt") {
    const d = new Date(String(value));
    if (!Number.isNaN(d.getTime())) {
      return `${formatLocaleET(d)} ET`;
    }
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function BookingAuditDialog({ booking, onClose }: { booking: AdminBooking | null; onClose: () => void }) {
  const enabled = !!booking;
  const { data: logs, isLoading } = useListBookingAuditLogs(booking?.id ?? 0);

  return (
    <Dialog open={enabled} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-5 w-5" /> Edit history
          </DialogTitle>
          <DialogDescription>
            {booking
              ? `Admin edits to "${booking.title}"${booking.recurringGroupId ? " (and other occurrences in the same series)" : ""}. Edits by the booking owner are not recorded.`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="h-32 bg-muted animate-pulse rounded-md" />
        ) : !logs || logs.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No admin edits have been recorded for this booking.
          </div>
        ) : (
          <div className="space-y-3">
            {logs.map((entry) => (
              <div key={entry.id} className="border rounded-md p-3 space-y-2 bg-muted/20">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="text-sm">
                    <div className="font-medium">{entry.adminName}</div>
                    <div className="text-xs text-muted-foreground">{entry.adminEmail}</div>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <div>{formatLocaleET(entry.createdAt)} ET</div>
                    <div className="mt-0.5">{formatRelativeTime(typeof entry.createdAt === "string" ? entry.createdAt : new Date(entry.createdAt).toISOString())}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className="text-xs gap-1">
                    {entry.scope === "series" ? <><Repeat className="h-3 w-3" /> Series edit</> : <><Pencil className="h-3 w-3" /> Single edit</>}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    Owner: <span className="font-mono">{entry.ownerEmail}</span>
                  </span>
                </div>
                <div className="border-t pt-2 space-y-1.5">
                  {entry.changes.length === 0 ? (
                    <div className="text-xs text-muted-foreground">No field changes recorded.</div>
                  ) : (
                    entry.changes.map((c, i) => (
                      <div key={i} className="text-xs">
                        <span className="font-medium">{AUDIT_FIELD_LABELS[c.field] ?? c.field}:</span>
                        <span className="ml-2 line-through text-muted-foreground">{formatAuditValue(c.field, c.before)}</span>
                        <span className="mx-1.5 text-muted-foreground">→</span>
                        <span className="font-medium">{formatAuditValue(c.field, c.after)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);
  if (diffMinutes < 1) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { timeZone: "America/New_York" });
}

function operationBadgeClass(op: string): string {
  switch (op) {
    case "create":
      return "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400";
    case "update":
      return "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400";
    case "delete":
      return "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400";
    default:
      return "bg-muted text-muted-foreground";
  }
}

function GraphFailuresManager({ onOpenBooking }: { onOpenBooking: (bookingId: number) => void }) {
  const qc = useQueryClient();
  const { data: rooms } = useListAdminRooms();
  const [roomFilter, setRoomFilter] = useState<string>("all");
  const [operationFilter, setOperationFilter] = useState<string>("all");
  const [includeAcknowledged, setIncludeAcknowledged] = useState(false);

  const queryParams = {
    ...(roomFilter !== "all" ? { roomId: parseInt(roomFilter, 10) } : {}),
    ...(operationFilter !== "all" ? { operation: operationFilter as "create" | "update" | "delete" } : {}),
    includeAcknowledged,
  };

  const { data: failures, isLoading, refetch, isRefetching } = useListAdminGraphFailures(queryParams);
  const acknowledge = useAcknowledgeAdminGraphFailure();
  const unacknowledge = useUnacknowledgeAdminGraphFailure();

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminGraphFailuresQueryKey().slice(0, 1) });
  };

  const handleAcknowledge = async (id: number) => {
    try {
      await acknowledge.mutateAsync({ id });
      toast.success("Marked as acknowledged");
      invalidate();
    } catch {
      toast.error("Failed to acknowledge entry");
    }
  };

  const handleUnacknowledge = async (id: number) => {
    try {
      await unacknowledge.mutateAsync({ id });
      toast.success("Acknowledgement cleared");
      invalidate();
    } catch {
      toast.error("Failed to clear acknowledgement");
    }
  };

  const hasFilters = roomFilter !== "all" || operationFilter !== "all" || includeAcknowledged;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            Calendar Sync Issues
          </CardTitle>
          <CardDescription>
            Recent Microsoft 365 Graph API failures from creating, updating, or deleting room calendar events.
            Entries older than 30 days are removed automatically.
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          disabled={isLoading || isRefetching}
          className="gap-1.5 whitespace-nowrap"
        >
          {isRefetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5 min-w-[200px]">
            <Label className="text-xs">Room</Label>
            <Select value={roomFilter} onValueChange={setRoomFilter}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All rooms</SelectItem>
                {(rooms ?? []).map(r => (
                  <SelectItem key={r.id} value={String(r.id)}>{r.displayName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 min-w-[160px]">
            <Label className="text-xs">Operation</Label>
            <Select value={operationFilter} onValueChange={setOperationFilter}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All operations</SelectItem>
                <SelectItem value="create">Create</SelectItem>
                <SelectItem value="update">Update</SelectItem>
                <SelectItem value="delete">Delete</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 h-9">
            <Switch
              id="include-ack"
              checked={includeAcknowledged}
              onCheckedChange={setIncludeAcknowledged}
            />
            <Label htmlFor="include-ack" className="text-sm cursor-pointer">
              Show acknowledged
            </Label>
          </div>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setRoomFilter("all"); setOperationFilter("all"); setIncludeAcknowledged(false); }}
              className="h-9"
            >
              Clear filters
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="h-32 bg-muted animate-pulse rounded-md" />
        ) : !failures || failures.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <CheckCircle2 className="h-10 w-10 text-green-500 mb-3" />
            <div className="font-medium">
              {hasFilters ? "No failures match these filters" : "No recent sync failures"}
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              {hasFilters
                ? "Try widening the filters above or showing acknowledged entries."
                : "Microsoft 365 calendar operations have been running cleanly."}
            </p>
          </div>
        ) : (
          <div className="border rounded-md overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 border-b">
                <tr>
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">Operation</th>
                  <th className="px-4 py-3 font-medium">Room</th>
                  <th className="px-4 py-3 font-medium">Booking</th>
                  <th className="px-4 py-3 font-medium">Error</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {failures.map((f) => {
                  const isAck = !!f.acknowledgedAt;
                  return (
                    <tr key={f.id} className={`border-b last:border-0 hover:bg-muted/30 align-top ${isAck ? "opacity-70" : ""}`}>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium">{formatRelativeTime(f.createdAt)}</div>
                        <div className="text-xs text-muted-foreground">
                          {formatLocaleET(f.createdAt)} ET
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium capitalize ${operationBadgeClass(f.operation)}`}>
                          {f.operation}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {f.roomName ?? (f.roomId != null ? <span className="text-muted-foreground">#{f.roomId}</span> : <span className="text-muted-foreground">—</span>)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {f.bookingId != null ? (
                          <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0 font-mono text-xs"
                            onClick={() => onOpenBooking(f.bookingId!)}
                          >
                            #{f.bookingId}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground text-xs">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-[420px]">
                        <div className="text-xs whitespace-pre-wrap break-words">{f.errorMessage}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isAck ? (
                          <div className="flex flex-col gap-1.5">
                            <Badge variant="secondary" className="gap-1 w-fit text-xs">
                              <CheckCircle2 className="h-3 w-3" /> Acknowledged
                            </Badge>
                            {f.acknowledgedByEmail && (
                              <div className="text-xs text-muted-foreground">by {f.acknowledgedByEmail}</div>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs gap-1 w-fit"
                              onClick={() => handleUnacknowledge(f.id)}
                              disabled={unacknowledge.isPending}
                            >
                              Reopen
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() => handleAcknowledge(f.id)}
                            disabled={acknowledge.isPending}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Acknowledge
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type RoomFormData = {
  displayName: string;
  mailboxAddress: string;
  capacity: number;
  bufferMinutes: number;
  building: string;
  floor: string;
  description: string;
  active: boolean;
  guestBookable: boolean;
  setupOptions: string[];
};

const emptyRoomForm = (): RoomFormData => ({
  displayName: "",
  mailboxAddress: "",
  capacity: 10,
  bufferMinutes: 15,
  building: "",
  floor: "",
  description: "",
  active: true,
  guestBookable: true,
  setupOptions: ["boardroom", "classroom", "u-shape", "theatre"],
});

function roomToForm(room: Room): RoomFormData {
  return {
    displayName: room.displayName,
    mailboxAddress: room.mailboxAddress,
    capacity: room.capacity,
    bufferMinutes: room.bufferMinutes,
    building: room.building ?? "",
    floor: room.floor ?? "",
    description: room.description ?? "",
    active: room.active,
    guestBookable: room.guestBookable,
    setupOptions: (room.setupOptions as string[]) ?? [],
  };
}

function toggleSetupOption(current: string[], option: string): string[] {
  return current.includes(option)
    ? current.filter(o => o !== option)
    : [...current, option];
}

function RoomsManager() {
  const qc = useQueryClient();
  const { data: rooms, isLoading } = useListAdminRooms();
  const { data: m365Status } = useGetAdminM365Status();
  const createRoom = useCreateAdminRoom();
  const updateRoom = useUpdateAdminRoom();
  const deleteRoom = useDeleteAdminRoom();
  const syncRooms = useSyncRoomsFromM365();

  const setupCatalog = useSetupOptionsCatalog();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [form, setForm] = useState<RoomFormData>(emptyRoomForm());
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null);
  const [syncPlan, setSyncPlan] = useState<SyncRoomsFromM365Result | null>(null);
  const [isApplyingSync, setIsApplyingSync] = useState(false);

  const handleStartSync = async () => {
    try {
      const plan = await syncRooms.mutateAsync({ data: { dryRun: true } });
      if (plan.added === 0 && plan.updated === 0 && plan.deactivated === 0) {
        toast.success("Already in sync with Microsoft 365 — nothing to change.", {
          description: `${plan.tenantTotal} tenant room${plan.tenantTotal !== 1 ? "s" : ""} match your local directory.`,
        });
        return;
      }
      setSyncPlan(plan);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load preview from Microsoft 365";
      toast.error(message, { duration: 10000 });
    }
  };

  const handleApplySync = async () => {
    setIsApplyingSync(true);
    try {
      const result = await syncRooms.mutateAsync({ data: { dryRun: false } });
      const parts: string[] = [];
      if (result.added > 0) parts.push(`${result.added} added`);
      if (result.updated > 0) parts.push(`${result.updated} updated`);
      if (result.deactivated > 0) parts.push(`${result.deactivated} deactivated`);
      toast.success(
        parts.length > 0 ? `Sync complete: ${parts.join(", ")}.` : "Sync complete — no changes were needed.",
        { description: `${result.tenantTotal} room${result.tenantTotal !== 1 ? "s" : ""} discovered in your tenant.` },
      );
      setSyncPlan(null);
      invalidate();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to apply sync";
      toast.error(message, { duration: 10000 });
    } finally {
      setIsApplyingSync(false);
    }
  };

  const m365Configured = m365Status?.status !== "not_configured";
  const m365Connected = m365Status?.status === "connected";
  const isLoadingPreview = syncRooms.isPending && !isApplyingSync && !syncPlan;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminRoomsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() });
  };

  const openAdd = () => {
    setEditingRoom(null);
    setForm(emptyRoomForm());
    setDialogOpen(true);
  };

  const openEdit = (room: Room) => {
    setEditingRoom(room);
    setForm(roomToForm(room));
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      displayName: form.displayName,
      mailboxAddress: form.mailboxAddress,
      capacity: form.capacity,
      bufferMinutes: form.bufferMinutes,
      building: form.building || undefined,
      floor: form.floor || undefined,
      description: form.description || undefined,
      active: form.active,
      guestBookable: form.guestBookable,
      setupOptions: form.setupOptions,
    };

    try {
      if (editingRoom) {
        await updateRoom.mutateAsync({ id: editingRoom.id, data: payload });
        toast.success("Room updated");
      } else {
        await createRoom.mutateAsync({ data: payload });
        toast.success("Room created");
      }
      invalidate();
      setDialogOpen(false);
    } catch {
      toast.error(editingRoom ? "Failed to update room" : "Failed to create room");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteRoom.mutateAsync({ id: deleteTarget.id });
      toast.success("Room deleted");
      invalidate();
    } catch {
      toast.error("Failed to delete room");
    } finally {
      setDeleteTarget(null);
    }
  };

  const isSubmitting = createRoom.isPending || updateRoom.isPending;

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Spaces Directory</CardTitle>
            <CardDescription>Manage bookable rooms across your organization.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleStartSync}
              disabled={!m365Configured || syncRooms.isPending}
              className="gap-2"
              title={
                !m365Configured
                  ? "Microsoft 365 credentials are not set"
                  : m365Connected
                    ? "Reconcile this room directory with your Microsoft 365 tenant"
                    : m365Status?.message
                      ? `Microsoft 365 status: ${m365Status.message}. Click to try the sync anyway.`
                      : "Reconcile this room directory with your Microsoft 365 tenant"
              }
            >
              {isLoadingPreview ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Sync from M365
            </Button>
            <Button onClick={openAdd} className="gap-2"><Plus className="h-4 w-4" /> Add Space</Button>
          </div>
        </CardHeader>
        <CardContent>
          {rooms?.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">No rooms configured yet.</div>
          ) : (
            <div className="border rounded-md overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Capacity</th>
                    <th className="px-4 py-3 font-medium">Buffer</th>
                    <th className="px-4 py-3 font-medium">Location</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Guests</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms?.map((room) => (
                    <tr key={room.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">{room.displayName}</td>
                      <td className="px-4 py-3">{room.capacity}</td>
                      <td className="px-4 py-3">{room.bufferMinutes}m</td>
                      <td className="px-4 py-3">{room.building || "—"}{room.floor ? ` (Fl ${room.floor})` : ""}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${room.active ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" : "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"}`}>
                          {room.active ? "Active" : "Offline"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${room.guestBookable ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"}`}>
                          {room.guestBookable ? "Allowed" : "M365 only"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(room)} className="gap-1">
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <Button variant="ghost" size="sm" className="text-destructive gap-1" onClick={() => setDeleteTarget(room)}>
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingRoom ? "Edit Room" : "Add New Space"}</DialogTitle>
            <DialogDescription>{editingRoom ? "Update room details below." : "Fill in the details for the new bookable space."}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 space-y-2">
                <Label htmlFor="displayName">Room Name *</Label>
                <Input id="displayName" value={form.displayName} onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))} required />
              </div>
              <div className="col-span-2 space-y-2">
                <Label htmlFor="mailboxAddress">Mailbox Address *</Label>
                <Input id="mailboxAddress" type="email" placeholder="room@company.com" value={form.mailboxAddress} onChange={e => setForm(f => ({ ...f, mailboxAddress: e.target.value }))} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="capacity">Capacity *</Label>
                <Input id="capacity" type="number" min={1} value={form.capacity} onChange={e => setForm(f => ({ ...f, capacity: parseInt(e.target.value) || 1 }))} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bufferMinutes">Buffer (minutes)</Label>
                <Input id="bufferMinutes" type="number" min={0} value={form.bufferMinutes} onChange={e => setForm(f => ({ ...f, bufferMinutes: parseInt(e.target.value) || 0 }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="building">Building</Label>
                <Input id="building" placeholder="e.g. Main Office" value={form.building} onChange={e => setForm(f => ({ ...f, building: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="floor">Floor</Label>
                <Input id="floor" placeholder="e.g. 3" value={form.floor} onChange={e => setForm(f => ({ ...f, floor: e.target.value }))} />
              </div>
              <div className="col-span-2 space-y-2">
                <Label htmlFor="description">Description</Label>
                <Input id="description" placeholder="Optional description" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
              </div>
              <div className="col-span-2 space-y-2">
                <Label>Setup Configurations Available</Label>
                <div className="flex flex-wrap gap-2">
                  {setupCatalog.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No setup shapes defined. Add some in the "Setup Shapes" tab.</p>
                  ) : setupCatalog.map(option => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, setupOptions: toggleSetupOption(f.setupOptions, option.value) }))}
                      className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                        form.setupOptions.includes(option.value)
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-muted-foreground border-border hover:border-primary"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">Click to toggle which room setup styles are bookable. Manage the catalog in the "Setup Shapes" tab.</p>
              </div>
              <div className="col-span-2 flex items-center gap-3">
                <Switch id="active" checked={form.active} onCheckedChange={v => setForm(f => ({ ...f, active: v }))} />
                <Label htmlFor="active">Active (visible to users)</Label>
              </div>
              <div className="col-span-2 flex items-center gap-3">
                <Switch id="guestBookable" checked={form.guestBookable} onCheckedChange={v => setForm(f => ({ ...f, guestBookable: v }))} />
                <Label htmlFor="guestBookable">Available to guests</Label>
                <span className="text-xs text-muted-foreground">When off, only signed-in Microsoft 365 users can see and book this room.</span>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {editingRoom ? "Save Changes" : "Create Room"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!syncPlan} onOpenChange={open => { if (!open && !isApplyingSync) setSyncPlan(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Review Microsoft 365 sync</DialogTitle>
            <DialogDescription>
              Discovered {syncPlan?.tenantTotal ?? 0} room{syncPlan?.tenantTotal === 1 ? "" : "s"} in your tenant. Review the changes below before applying. Local-only fields (buffer, setup configurations, building, floor) are preserved.
            </DialogDescription>
          </DialogHeader>

          {syncPlan && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-md border p-3 bg-green-50 dark:bg-green-900/10">
                  <div className="text-2xl font-bold text-green-700 dark:text-green-400">{syncPlan.added}</div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mt-1">To add</div>
                </div>
                <div className="rounded-md border p-3 bg-blue-50 dark:bg-blue-900/10">
                  <div className="text-2xl font-bold text-blue-700 dark:text-blue-400">{syncPlan.updated}</div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mt-1">To update</div>
                </div>
                <div className="rounded-md border p-3 bg-amber-50 dark:bg-amber-900/10">
                  <div className="text-2xl font-bold text-amber-700 dark:text-amber-400">{syncPlan.deactivated}</div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mt-1">To deactivate</div>
                </div>
              </div>

              <div className="max-h-[360px] overflow-y-auto space-y-4 pr-1">
                {syncPlan.addedRooms.length > 0 && (
                  <div>
                    <div className="text-sm font-medium mb-2 flex items-center gap-2">
                      <Plus className="h-4 w-4 text-green-600" /> New rooms ({syncPlan.addedRooms.length})
                    </div>
                    <ul className="text-sm space-y-1 border rounded-md divide-y">
                      {syncPlan.addedRooms.map(r => (
                        <li key={r.mailboxAddress} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium truncate">{r.displayName}</div>
                            <div className="text-xs text-muted-foreground truncate">{r.mailboxAddress}</div>
                            {(r.building || r.floor) && (
                              <div className="text-xs text-muted-foreground truncate mt-0.5">
                                {[r.building, r.floor ? `Floor ${r.floor}` : null].filter(Boolean).join(" · ")}
                              </div>
                            )}
                          </div>
                          <Badge variant="outline" className="text-xs whitespace-nowrap">cap {r.capacity}</Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {syncPlan.updatedRooms.length > 0 && (
                  <div>
                    <div className="text-sm font-medium mb-2 flex items-center gap-2">
                      <Pencil className="h-4 w-4 text-blue-600" /> Updates ({syncPlan.updatedRooms.length})
                    </div>
                    <ul className="text-sm space-y-1 border rounded-md divide-y">
                      {syncPlan.updatedRooms.map(u => (
                        <li key={u.id} className="px-3 py-2">
                          <div className="font-medium truncate">{u.displayNameAfter}</div>
                          <div className="text-xs text-muted-foreground truncate">{u.mailboxAddress}</div>
                          <div className="text-xs mt-1 space-y-0.5">
                            {u.displayNameBefore !== u.displayNameAfter && (
                              <div>Name: <span className="line-through text-muted-foreground">{u.displayNameBefore}</span> → <span className="font-medium">{u.displayNameAfter}</span></div>
                            )}
                            {u.capacityBefore !== u.capacityAfter && (
                              <div>Capacity: <span className="line-through text-muted-foreground">{u.capacityBefore}</span> → <span className="font-medium">{u.capacityAfter}</span></div>
                            )}
                            {u.buildingBefore !== u.buildingAfter && (
                              <div>Building: <span className="line-through text-muted-foreground">{u.buildingBefore ?? "—"}</span> → <span className="font-medium">{u.buildingAfter ?? "—"}</span></div>
                            )}
                            {u.floorBefore !== u.floorAfter && (
                              <div>Floor: <span className="line-through text-muted-foreground">{u.floorBefore ?? "—"}</span> → <span className="font-medium">{u.floorAfter ?? "—"}</span></div>
                            )}
                            {u.reactivated && (
                              <div className="text-green-700 dark:text-green-400">Will be reactivated.</div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {syncPlan.deactivatedRooms.length > 0 && (
                  <div>
                    <div className="text-sm font-medium mb-2 flex items-center gap-2 text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-4 w-4" /> Will be deactivated ({syncPlan.deactivatedRooms.length})
                    </div>
                    <div className="text-xs text-muted-foreground mb-2">
                      These rooms are no longer in your Microsoft 365 tenant directory. They will be marked inactive (hidden from users) but kept in the database so historical bookings remain intact.
                    </div>
                    <ul className="text-sm space-y-1 border border-amber-200 dark:border-amber-900/40 rounded-md divide-y divide-amber-200 dark:divide-amber-900/40">
                      {syncPlan.deactivatedRooms.map(r => (
                        <li key={r.id} className="px-3 py-2">
                          <div className="font-medium truncate">{r.displayName}</div>
                          <div className="text-xs text-muted-foreground truncate">{r.mailboxAddress}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setSyncPlan(null)} disabled={isApplyingSync}>Cancel</Button>
            <Button onClick={handleApplySync} disabled={isApplyingSync}>
              {isApplyingSync && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Apply changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.displayName}"?</AlertDialogTitle>
            <AlertDialogDescription>This will permanently remove the room and cannot be undone. Existing bookings will remain in the database.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleteRoom.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete Room"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

type ContactFormData = { name: string; email: string; roomId: string };

function ContactsManager() {
  const qc = useQueryClient();
  const { data: contacts, isLoading } = useListAdminContacts();
  const createContact = useCreateAdminContact();
  const deleteContact = useDeleteAdminContact();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<ContactFormData>({ name: "", email: "", roomId: "" });
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string } | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: getListAdminContactsQueryKey() });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createContact.mutateAsync({
        data: {
          name: form.name,
          email: form.email,
          roomId: form.roomId ? Number(form.roomId) : undefined,
        },
      });
      toast.success("Contact added");
      invalidate();
      setDialogOpen(false);
      setForm({ name: "", email: "", roomId: "" });
    } catch {
      toast.error("Failed to add contact");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteContact.mutateAsync({ id: deleteTarget.id });
      toast.success("Contact removed");
      invalidate();
    } catch {
      toast.error("Failed to remove contact");
    } finally {
      setDeleteTarget(null);
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Admin Contacts</CardTitle>
            <CardDescription>People who receive notification emails for bookings.</CardDescription>
          </div>
          <Button onClick={() => setDialogOpen(true)} className="gap-2"><Plus className="h-4 w-4" /> Add Contact</Button>
        </CardHeader>
        <CardContent>
          {contacts?.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">No contacts configured yet.</div>
          ) : (
            <div className="border rounded-md overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Scope</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts?.map((c) => (
                    <tr key={c.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">{c.name}</td>
                      <td className="px-4 py-3">{c.email}</td>
                      <td className="px-4 py-3">{c.roomId ? `Room #${c.roomId}` : "Global"}</td>
                      <td className="px-4 py-3">
                        <Button variant="ghost" size="sm" className="text-destructive gap-1" onClick={() => setDeleteTarget({ id: c.id, name: c.name })}>
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Admin Contact</DialogTitle>
            <DialogDescription>This person will receive email notifications for new and cancelled bookings.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAdd} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cname">Full Name *</Label>
              <Input id="cname" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cemail">Email Address *</Label>
              <Input id="cemail" type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="croomId">Room ID (leave blank for global)</Label>
              <Input id="croomId" type="number" placeholder="e.g. 1" value={form.roomId} onChange={e => setForm(f => ({ ...f, roomId: e.target.value }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createContact.isPending}>
                {createContact.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Add Contact
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove "{deleteTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>They will no longer receive booking notification emails.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleteContact.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function BrandingManager() {
  const qc = useQueryClient();
  const { data: branding, isLoading } = useGetBranding();
  const updateBranding = useUpdateBranding();

  const [form, setForm] = useState({ appName: "", primaryColor: "#3b82f6", accentColor1: "#22c55e", accentColor2: "#f59e0b", backgroundColor: "#f7f5f0" });
  const [colorErrors, setColorErrors] = useState<Partial<Record<"primaryColor" | "accentColor1" | "accentColor2" | "backgroundColor", string>>>({});
  const [logoError, setLogoError] = useState<string | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isRemovingLogo, setIsRemovingLogo] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const MAX_LOGO_BYTES = 2 * 1024 * 1024;
  const ACCEPTED_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "image/svg+xml", "image/webp"]);
  const ACCEPTED_EXTS = /\.(png|jpe?g|svg|webp)$/i;
  const ACCEPT_ATTR = "image/png,image/jpeg,image/jpg,image/svg+xml,image/webp,.png,.jpg,.jpeg,.svg,.webp";

  async function handleLogoUpload(file: File) {
    setLogoError(null);
    setIsUploadingLogo(true);
    try {
      // Send the image as a base64 data URL in a JSON body rather than
      // multipart/form-data: the deployment edge blocks raw binary uploads.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Could not read the selected file."));
        reader.readAsDataURL(file);
      });
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/branding/logo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ filename: file.name, contentType: file.type, data: dataUrl }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }));
        throw new Error(body.error || `Upload failed (${res.status})`);
      }
      await qc.invalidateQueries();
      toast.success("Logo uploaded");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to upload logo";
      setLogoError(msg);
      toast.error(msg);
    } finally {
      setIsUploadingLogo(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleLogoRemove() {
    setLogoError(null);
    setIsRemovingLogo(true);
    try {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/branding/logo", {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as { error?: string }));
        throw new Error(body.error || `Remove failed (${res.status})`);
      }
      await qc.invalidateQueries();
      toast.success("Logo removed");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to remove logo";
      setLogoError(msg);
      toast.error(msg);
    } finally {
      setIsRemovingLogo(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setLogoError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    const typeOk = ACCEPTED_MIMES.has(file.type) || (file.type === "" && ACCEPTED_EXTS.test(file.name));
    if (!typeOk) {
      setLogoError(`Unsupported file type${file.type ? ` (${file.type})` : ""}. Use PNG, JPEG, SVG, or WebP.`);
      e.target.value = "";
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(`File is too large. Maximum size is ${Math.round(MAX_LOGO_BYTES / 1024 / 1024)} MB.`);
      e.target.value = "";
      return;
    }
    void handleLogoUpload(file);
  }

  useEffect(() => {
    if (branding) {
      setForm({
        appName: branding.appName ?? "",
        primaryColor: hslStringToHex(branding.primaryColor) ?? "#3b82f6",
        accentColor1: hslStringToHex(branding.accentColor1) ?? "#22c55e",
        accentColor2: hslStringToHex(branding.accentColor2) ?? "#f59e0b",
        backgroundColor: hslStringToHex(branding.backgroundColor) ?? "#f7f5f0",
      });
    }
  }, [branding]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fields = ["primaryColor", "accentColor1", "accentColor2", "backgroundColor"] as const;
    const errors: typeof colorErrors = {};
    const hslPayload: Record<string, string> = {};
    for (const key of fields) {
      const hex = form[key];
      if (!isValidHex(hex)) {
        errors[key] = "Enter a HEX color like #FA7517 or #fa7";
        continue;
      }
      const hsl = hexToHslString(hex);
      if (!hsl) {
        errors[key] = "Couldn't read that color — try a value like #FA7517";
        continue;
      }
      hslPayload[key] = hsl;
    }
    setColorErrors(errors);
    if (Object.keys(errors).length > 0) {
      toast.error("Fix the highlighted color values before saving");
      return;
    }
    try {
      await updateBranding.mutateAsync({ data: { appName: form.appName, ...hslPayload } });
      toast.success("Branding updated — reloading to apply new colors");
      setTimeout(() => window.location.reload(), 800);
    } catch {
      toast.error("Failed to update branding");
    }
  };

  function renderColorField(
    key: "primaryColor" | "accentColor1" | "accentColor2" | "backgroundColor",
    label: string,
    helper?: string,
  ) {
    const value = form[key];
    const swatchValue = expandHexForPicker(value) ?? "#000000";
    const error = colorErrors[key];
    return (
      <div className="space-y-2">
        <Label htmlFor={key}>{label}</Label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={`${label} color picker`}
            value={swatchValue}
            onChange={e => {
              const hex = e.target.value;
              setForm(f => ({ ...f, [key]: hex }));
              setColorErrors(prev => ({ ...prev, [key]: undefined }));
            }}
            className="h-9 w-12 shrink-0 cursor-pointer rounded border bg-transparent p-0.5"
          />
          <Input
            id={key}
            placeholder="#FA7517"
            value={value}
            onChange={e => {
              const v = e.target.value;
              setForm(f => ({ ...f, [key]: v }));
              setColorErrors(prev => ({ ...prev, [key]: v && !isValidHex(v) ? "Enter a HEX color like #FA7517 or #fa7" : undefined }));
            }}
            aria-invalid={!!error}
          />
        </div>
        {helper && !error && <p className="text-xs text-muted-foreground">{helper}</p>}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    );
  }

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card className="max-w-2xl">
      <form onSubmit={handleSubmit}>
        <CardHeader>
          <CardTitle>Platform Branding</CardTitle>
          <CardDescription>Customize the look and feel. Pick colors with the swatch or paste a HEX value (e.g. #FA7517).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Logo</Label>
            <div className="flex items-start gap-4">
              <div className="h-28 w-28 shrink-0 rounded-md border bg-muted flex items-center justify-center overflow-hidden">
                {branding?.logoUrl ? (
                  <img
                    src={branding.logoUrl}
                    alt="Current logo"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <ImageOff className="h-6 w-6 text-muted-foreground" />
                )}
              </div>
              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap gap-2 items-center">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPT_ATTR}
                    onChange={handleFileChange}
                    disabled={isUploadingLogo || isRemovingLogo}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploadingLogo || isRemovingLogo}
                  >
                    {isUploadingLogo ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                    {branding?.logoUrl ? "Replace logo" : "Choose logo"}
                  </Button>
                  {branding?.logoUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleLogoRemove}
                      disabled={isUploadingLogo || isRemovingLogo}
                    >
                      {isRemovingLogo ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
                      Remove logo
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  PNG, JPEG, SVG, or WebP. Max {Math.round(MAX_LOGO_BYTES / 1024 / 1024)} MB. Uploads immediately when you pick a file.
                </p>
                {logoError && (
                  <p className="text-xs text-destructive">{logoError}</p>
                )}
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="appName">Application Name</Label>
            <Input id="appName" value={form.appName} onChange={e => setForm(f => ({ ...f, appName: e.target.value }))} />
          </div>
          {renderColorField("primaryColor", "Primary Color")}
          {renderColorField("accentColor1", "Accent Color 1")}
          {renderColorField("accentColor2", "Accent Color 2")}
          {renderColorField("backgroundColor", "Background Color", "Page background. Pick a very light shade to keep text readable.")}
        </CardContent>
        <CardContent>
          <Button type="submit" disabled={updateBranding.isPending}>
            {updateBranding.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save Branding
          </Button>
        </CardContent>
      </form>
    </Card>
  );
}

function SettingsManager() {
  const { data: settings, isLoading } = useGetGlobalSettings();
  const updateSettings = useUpdateGlobalSettings();

  const [form, setForm] = useState({ defaultBufferMinutes: 0, bookingWindowDays: 0, minBookingMinutes: 0, maxBookingMinutes: 0 });

  useEffect(() => {
    if (settings) {
      setForm({
        defaultBufferMinutes: settings.defaultBufferMinutes,
        bookingWindowDays: settings.bookingWindowDays,
        minBookingMinutes: settings.minBookingMinutes,
        maxBookingMinutes: settings.maxBookingMinutes,
      });
    }
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateSettings.mutateAsync({ data: form });
      toast.success("Settings updated");
    } catch {
      toast.error("Failed to update settings");
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card className="max-w-2xl">
      <form onSubmit={handleSubmit}>
        <CardHeader>
          <CardTitle>Global Settings</CardTitle>
          <CardDescription>Configure booking rules that apply across all rooms.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {[
              { id: "buffer", label: "Default Buffer (minutes)", key: "defaultBufferMinutes" as const },
              { id: "window", label: "Booking Window (days ahead)", key: "bookingWindowDays" as const },
              { id: "min", label: "Min Booking Length (minutes)", key: "minBookingMinutes" as const },
              { id: "max", label: "Max Booking Length (minutes)", key: "maxBookingMinutes" as const },
            ].map(({ id, label, key }) => (
              <div key={id} className="space-y-2">
                <Label htmlFor={id}>{label}</Label>
                <Input
                  id={id}
                  type="number"
                  min={0}
                  value={form[key]}
                  onChange={e => setForm(f => ({ ...f, [key]: parseInt(e.target.value) || 0 }))}
                />
              </div>
            ))}
          </div>
        </CardContent>
        <CardContent>
          <Button type="submit" disabled={updateSettings.isPending}>
            {updateSettings.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save Settings
          </Button>
        </CardContent>
      </form>
    </Card>
  );
}

function SetupConfigsManager() {
  const qc = useQueryClient();
  const { data: configs, isLoading } = useListAdminSetupConfigs();
  const createConfig = useCreateSetupConfig();
  const updateConfig = useUpdateSetupConfig();
  const deleteConfig = useDeleteSetupConfig();

  const [addForm, setAddForm] = useState({ value: "", label: "", capacity: "10" });
  const [valueTouched, setValueTouched] = useState(false);
  const [editing, setEditing] = useState<SetupConfig | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editCapacity, setEditCapacity] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SetupConfig | null>(null);
  const [deleteUsage, setDeleteUsage] = useState<{ bookingCount: number; roomCount: number } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminSetupConfigsQueryKey() });
    qc.invalidateQueries({ queryKey: getListSetupConfigsQueryKey() });
    qc.invalidateQueries({ queryKey: getListAdminRoomsQueryKey() });
    qc.invalidateQueries({ queryKey: getListRoomsQueryKey() });
    qc.invalidateQueries({ queryKey: getListBookingsQueryKey() });
    qc.invalidateQueries({ queryKey: getListAdminBookingsQueryKey() });
  };

  const slugify = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

  const handleLabelChange = (label: string) => {
    setAddForm(f => ({ ...f, label, value: valueTouched ? f.value : slugify(label) }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = addForm.value.trim().toLowerCase();
    const label = addForm.label.trim();
    if (!value || !label) {
      toast.error("Both name and identifier are required.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(value)) {
      toast.error("Identifier must be lowercase letters, digits, and hyphens (e.g. \"hollow-square\").");
      return;
    }
    const capacity = Math.max(1, parseInt(addForm.capacity, 10) || 1);
    try {
      await createConfig.mutateAsync({ data: { value, label, capacity } });
      toast.success(`Added "${label}".`);
      setAddForm({ value: "", label: "", capacity: "10" });
      setValueTouched(false);
      invalidate();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to add setup shape";
      toast.error(message);
    }
  };

  const handleToggleActive = async (c: SetupConfig) => {
    try {
      await updateConfig.mutateAsync({ id: c.id, data: { active: !c.active } });
      toast.success(c.active ? `"${c.label}" hidden from new bookings.` : `"${c.label}" available again.`);
      invalidate();
    } catch {
      toast.error("Failed to update setup shape");
    }
  };

  const handleMove = async (c: SetupConfig, direction: -1 | 1) => {
    if (!configs) return;
    const sorted = [...configs].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
    const idx = sorted.findIndex(x => x.id === c.id);
    const swap = sorted[idx + direction];
    if (!swap) return;
    try {
      await Promise.all([
        updateConfig.mutateAsync({ id: c.id, data: { sortOrder: swap.sortOrder } }),
        updateConfig.mutateAsync({ id: swap.id, data: { sortOrder: c.sortOrder } }),
      ]);
      invalidate();
    } catch {
      toast.error("Failed to reorder");
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const label = editLabel.trim();
    if (!label) { toast.error("Name is required."); return; }
    const capacity = Math.max(1, parseInt(editCapacity, 10) || 1);
    try {
      await updateConfig.mutateAsync({ id: editing.id, data: { label, capacity } });
      toast.success("Saved.");
      setEditing(null);
      invalidate();
    } catch {
      toast.error("Failed to save");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteConfig.mutateAsync({ id: deleteTarget.id });
      toast.success(`Deleted "${deleteTarget.label}".`);
      setDeleteTarget(null);
      setDeleteUsage(null);
      invalidate();
    } catch (err: unknown) {
      const e = err as { status?: number; data?: { bookingCount?: number; roomCount?: number }; message?: string };
      if (e?.status === 409) {
        setDeleteUsage({
          bookingCount: e.data?.bookingCount ?? 0,
          roomCount: e.data?.roomCount ?? 0,
        });
      } else {
        toast.error(e?.message ?? "Failed to delete setup shape");
      }
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  const sorted = [...(configs ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label),
  );

  return (
    <div className="space-y-6 max-w-3xl">
      <Card>
        <CardHeader>
          <CardTitle>Setup Shapes</CardTitle>
          <CardDescription>
            Define the room configurations (boardroom, classroom, U-shape, …) that admins can attach to rooms and that users pick when booking.
            Deactivate a shape to hide it from new bookings without affecting historical bookings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {sorted.length === 0 ? (
            <p className="text-sm text-muted-foreground">No shapes yet — add one below.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {sorted.map((c, idx) => {
                const isEditing = editing?.id === c.id;
                return (
                  <li key={c.id} className="px-3 py-2 flex items-center gap-3">
                    <div className="flex flex-col">
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                        onClick={() => handleMove(c, -1)}
                        disabled={idx === 0 || updateConfig.isPending}
                        aria-label="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                        onClick={() => handleMove(c, 1)}
                        disabled={idx === sorted.length - 1 || updateConfig.isPending}
                        aria-label="Move down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <Input
                            value={editLabel}
                            onChange={e => setEditLabel(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === "Enter") { e.preventDefault(); handleSaveEdit(); }
                              if (e.key === "Escape") setEditing(null);
                            }}
                            autoFocus
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <Input
                              type="number"
                              min="1"
                              value={editCapacity}
                              onChange={e => setEditCapacity(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === "Enter") { e.preventDefault(); handleSaveEdit(); }
                                if (e.key === "Escape") setEditing(null);
                              }}
                              className="w-20"
                              aria-label="Capacity"
                            />
                            <span className="text-xs text-muted-foreground">seats</span>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="font-medium truncate">{c.label}</div>
                          <div className="text-xs text-muted-foreground truncate font-mono">{c.value} · holds {c.capacity} seats</div>
                        </>
                      )}
                    </div>
                    {!c.active && <Badge variant="outline" className="text-xs">Inactive</Badge>}
                    {isEditing ? (
                      <>
                        <Button size="sm" onClick={handleSaveEdit} disabled={updateConfig.isPending}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Switch
                          checked={c.active}
                          onCheckedChange={() => handleToggleActive(c)}
                          disabled={updateConfig.isPending}
                          aria-label={c.active ? "Deactivate" : "Activate"}
                        />
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(c); setEditLabel(c.label); setEditCapacity(String(c.capacity)); }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => { setDeleteTarget(c); setDeleteUsage(null); }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <form onSubmit={handleCreate}>
          <CardHeader>
            <CardTitle>Add a Setup Shape</CardTitle>
            <CardDescription>The identifier is the stable key stored on rooms and bookings — it can't be changed later.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="new-shape-label">Display name</Label>
              <Input
                id="new-shape-label"
                placeholder="e.g. Hollow Square"
                value={addForm.label}
                onChange={e => handleLabelChange(e.target.value)}
                maxLength={80}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-shape-value">Identifier</Label>
              <Input
                id="new-shape-value"
                placeholder="e.g. hollow-square"
                value={addForm.value}
                onChange={e => { setValueTouched(true); setAddForm(f => ({ ...f, value: e.target.value })); }}
                pattern="[a-z0-9][a-z0-9\-]*"
                maxLength={64}
                required
              />
              <p className="text-xs text-muted-foreground">Lowercase letters, digits, and hyphens.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-shape-capacity">Capacity (seats)</Label>
              <Input
                id="new-shape-capacity"
                type="number"
                min="1"
                placeholder="e.g. 26"
                value={addForm.capacity}
                onChange={e => setAddForm(f => ({ ...f, capacity: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">Max seats this layout holds.</p>
            </div>
          </CardContent>
          <CardContent>
            <Button type="submit" disabled={createConfig.isPending} className="gap-2">
              {createConfig.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              <Plus className="h-4 w-4" /> Add Shape
            </Button>
          </CardContent>
        </form>
      </Card>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) { setDeleteTarget(null); setDeleteUsage(null); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteUsage ? `Cannot delete "${deleteTarget?.label}"` : `Delete "${deleteTarget?.label}"?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteUsage ? (
                <>
                  This shape is currently used by{" "}
                  {deleteUsage.bookingCount > 0 && (<><strong>{deleteUsage.bookingCount}</strong> booking{deleteUsage.bookingCount === 1 ? "" : "s"}</>)}
                  {deleteUsage.bookingCount > 0 && deleteUsage.roomCount > 0 && " and "}
                  {deleteUsage.roomCount > 0 && (<><strong>{deleteUsage.roomCount}</strong> room{deleteUsage.roomCount === 1 ? "" : "s"}</>)}
                  . Deactivate it instead to hide it from new bookings while preserving history.
                </>
              ) : (
                <>This shape will be removed from the catalog. If it isn't in use anywhere, it will be permanently deleted.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Close</AlertDialogCancel>
            {deleteUsage ? (
              <AlertDialogAction
                onClick={async (e) => {
                  e.preventDefault();
                  if (!deleteTarget) return;
                  await handleToggleActive(deleteTarget);
                  setDeleteTarget(null);
                  setDeleteUsage(null);
                }}
              >
                Deactivate Instead
              </AlertDialogAction>
            ) : (
              <AlertDialogAction
                onClick={async (e) => { e.preventDefault(); await handleDelete(); }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                Delete
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function EquipmentManager() {
  const qc = useQueryClient();
  const { data: items, isLoading } = useListAdminEquipmentItems();
  const createItem = useCreateEquipmentItem();
  const updateItem = useUpdateEquipmentItem();
  const deleteItem = useDeleteEquipmentItem();

  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<EquipmentItem | null>(null);
  const [editName, setEditName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<EquipmentItem | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminEquipmentItemsQueryKey() });
    qc.invalidateQueries({ queryKey: getListEquipmentItemsQueryKey() });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) { toast.error("Name is required."); return; }
    const maxOrder = Math.max(0, ...(items ?? []).map(i => i.sortOrder));
    try {
      await createItem.mutateAsync({ data: { name, sortOrder: maxOrder + 10 } });
      toast.success(`Added "${name}".`);
      setNewName("");
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add equipment");
    }
  };

  const handleToggleActive = async (i: EquipmentItem) => {
    try {
      await updateItem.mutateAsync({ id: i.id, data: { active: !i.active } });
      invalidate();
    } catch {
      toast.error("Failed to update equipment");
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const name = editName.trim();
    if (!name) { toast.error("Name is required."); return; }
    try {
      await updateItem.mutateAsync({ id: editing.id, data: { name } });
      toast.success("Saved.");
      setEditing(null);
      invalidate();
    } catch {
      toast.error("Failed to save");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteItem.mutateAsync({ id: deleteTarget.id });
      toast.success(`Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      invalidate();
    } catch {
      toast.error("Failed to delete equipment");
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  const sorted = [...(items ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6 max-w-3xl">
      <Card>
        <CardHeader>
          <CardTitle>Equipment</CardTitle>
          <CardDescription>
            Equipment options users can request when booking (projector, laptop, podium, …).
            Deactivate an item to hide it from new bookings without affecting historical bookings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {sorted.length === 0 ? (
            <p className="text-sm text-muted-foreground">No equipment yet — add some below.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {sorted.map(i => {
                const isEditing = editing?.id === i.id;
                return (
                  <li key={i.id} className="px-3 py-2 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <Input
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") { e.preventDefault(); handleSaveEdit(); }
                            if (e.key === "Escape") setEditing(null);
                          }}
                          autoFocus
                        />
                      ) : (
                        <div className="font-medium truncate">{i.name}</div>
                      )}
                    </div>
                    {!i.active && <Badge variant="outline" className="text-xs">Inactive</Badge>}
                    {isEditing ? (
                      <>
                        <Button size="sm" onClick={handleSaveEdit} disabled={updateItem.isPending}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Switch
                          checked={i.active}
                          onCheckedChange={() => handleToggleActive(i)}
                          disabled={updateItem.isPending}
                          aria-label={i.active ? "Deactivate" : "Activate"}
                        />
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(i); setEditName(i.name); }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(i)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <form onSubmit={handleCreate}>
          <CardHeader>
            <CardTitle>Add Equipment</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="new-equipment-name">Name</Label>
            <Input
              id="new-equipment-name"
              placeholder="e.g. Rally Bar Conference Camera"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              maxLength={120}
              required
            />
          </CardContent>
          <CardContent>
            <Button type="submit" disabled={createItem.isPending} className="gap-2">
              {createItem.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              <Plus className="h-4 w-4" /> Add Equipment
            </Button>
          </CardContent>
        </form>
      </Card>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This equipment option will be removed. Existing bookings that requested it are unaffected.
              Consider deactivating it instead to preserve it for reference.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => { e.preventDefault(); await handleDelete(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function RefreshmentsManager() {
  const qc = useQueryClient();
  const { data: items, isLoading } = useListAdminRefreshmentItems();
  const createItem = useCreateRefreshmentItem();
  const updateItem = useUpdateRefreshmentItem();
  const deleteItem = useDeleteRefreshmentItem();

  const [newForm, setNewForm] = useState({ name: "", price: "" });
  const [editing, setEditing] = useState<RefreshmentItem | null>(null);
  const [editForm, setEditForm] = useState({ name: "", price: "" });
  const [deleteTarget, setDeleteTarget] = useState<RefreshmentItem | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminRefreshmentItemsQueryKey() });
    qc.invalidateQueries({ queryKey: getListRefreshmentItemsQueryKey() });
  };

  const parsePriceCents = (s: string): number | null => {
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newForm.name.trim();
    if (!name) { toast.error("Name is required."); return; }
    const cents = parsePriceCents(newForm.price);
    if (cents === null) { toast.error("Enter a valid price (e.g. 0.50)."); return; }
    const maxOrder = Math.max(0, ...(items ?? []).map(i => i.sortOrder));
    try {
      await createItem.mutateAsync({ data: { name, unitPriceCents: cents, sortOrder: maxOrder + 10 } });
      toast.success(`Added "${name}".`);
      setNewForm({ name: "", price: "" });
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add refreshment");
    }
  };

  const handleToggleActive = async (i: RefreshmentItem) => {
    try {
      await updateItem.mutateAsync({ id: i.id, data: { active: !i.active } });
      invalidate();
    } catch {
      toast.error("Failed to update refreshment");
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    const name = editForm.name.trim();
    if (!name) { toast.error("Name is required."); return; }
    const cents = parsePriceCents(editForm.price);
    if (cents === null) { toast.error("Enter a valid price (e.g. 0.50)."); return; }
    try {
      await updateItem.mutateAsync({ id: editing.id, data: { name, unitPriceCents: cents } });
      toast.success("Saved.");
      setEditing(null);
      invalidate();
    } catch {
      toast.error("Failed to save");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteItem.mutateAsync({ id: deleteTarget.id });
      toast.success(`Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
      invalidate();
    } catch {
      toast.error("Failed to delete refreshment");
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  const sorted = [...(items ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6 max-w-3xl">
      <Card>
        <CardHeader>
          <CardTitle>Refreshments</CardTitle>
          <CardDescription>
            Refreshment options and prices users can order when booking. Prices are captured on each booking,
            so changing a price here won't affect existing bookings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {sorted.length === 0 ? (
            <p className="text-sm text-muted-foreground">No refreshments yet — add some below.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {sorted.map(i => {
                const isEditing = editing?.id === i.id;
                return (
                  <li key={i.id} className="px-3 py-2 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <Input
                            value={editForm.name}
                            onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))}
                            autoFocus
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-sm text-muted-foreground">$</span>
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={editForm.price}
                              onChange={e => setEditForm(f => ({ ...f, price: e.target.value }))}
                              className="w-24"
                              aria-label="Price"
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="font-medium truncate">{i.name}</div>
                          <div className="text-xs text-muted-foreground">${(i.unitPriceCents / 100).toFixed(2)} each</div>
                        </>
                      )}
                    </div>
                    {!i.active && <Badge variant="outline" className="text-xs">Inactive</Badge>}
                    {isEditing ? (
                      <>
                        <Button size="sm" onClick={handleSaveEdit} disabled={updateItem.isPending}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Switch
                          checked={i.active}
                          onCheckedChange={() => handleToggleActive(i)}
                          disabled={updateItem.isPending}
                          aria-label={i.active ? "Deactivate" : "Activate"}
                        />
                        <Button size="sm" variant="ghost" onClick={() => { setEditing(i); setEditForm({ name: i.name, price: (i.unitPriceCents / 100).toFixed(2) }); }}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(i)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <form onSubmit={handleCreate}>
          <CardHeader>
            <CardTitle>Add Refreshment</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="new-refreshment-name">Name</Label>
              <Input
                id="new-refreshment-name"
                placeholder="e.g. Bottled Water"
                value={newForm.name}
                onChange={e => setNewForm(f => ({ ...f, name: e.target.value }))}
                maxLength={120}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-refreshment-price">Price (each)</Label>
              <div className="flex items-center gap-1">
                <span className="text-sm text-muted-foreground">$</span>
                <Input
                  id="new-refreshment-price"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.50"
                  value={newForm.price}
                  onChange={e => setNewForm(f => ({ ...f, price: e.target.value }))}
                  required
                />
              </div>
            </div>
          </CardContent>
          <CardContent>
            <Button type="submit" disabled={createItem.isPending} className="gap-2">
              {createItem.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              <Plus className="h-4 w-4" /> Add Refreshment
            </Button>
          </CardContent>
        </form>
      </Card>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleteTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This refreshment option will be removed. Existing bookings that ordered it are unaffected.
              Consider deactivating it instead to preserve it for reference.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => { e.preventDefault(); await handleDelete(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function UsersTabBadge() {
  const { data } = useListAdminUsers({ status: "pending" });
  const count = data?.length ?? 0;
  if (count === 0) return null;
  return (
    <Badge variant="destructive" className="ml-1 h-5 min-w-5 px-1.5 text-xs">
      {count}
    </Badge>
  );
}

function UsersManager() {
  const qc = useQueryClient();
  const { user: currentUser } = useAuth();
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "rejected">("pending");
  const { data: users, isLoading } = useListAdminUsers({ status: statusFilter });
  const approve = useApproveAdminUser();
  const reject = useRejectAdminUser();
  const revoke = useRevokeAdminUser();
  const promote = usePromoteAdminUser();
  const demote = useDemoteAdminUser();

  const [confirm, setConfirm] = useState<
    | { action: "reject" | "revoke" | "promote" | "demote"; user: GuestUser }
    | null
  >(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAdminUsersQueryKey() });
    qc.invalidateQueries({ queryKey: getListAdminUsersQueryKey({ status: "pending" }) });
    qc.invalidateQueries({ queryKey: getListAdminUsersQueryKey({ status: "approved" }) });
    qc.invalidateQueries({ queryKey: getListAdminUsersQueryKey({ status: "rejected" }) });
    qc.invalidateQueries({ queryKey: getListAdminUsersQueryKey({ status: "all" }) });
  };

  const handleApprove = async (u: GuestUser) => {
    try {
      await approve.mutateAsync({ id: u.id });
      toast.success(`Approved ${u.name}`, { description: `${u.email} can now sign in.` });
      invalidate();
    } catch (err) {
      const e = err as { data?: { error?: string } };
      toast.error("Failed to approve", { description: e.data?.error ?? "Please try again." });
    }
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    const { action, user } = confirm;
    try {
      if (action === "reject") {
        await reject.mutateAsync({ id: user.id });
        toast.success(`Rejected ${user.name}`, { description: "They will see a 'not approved' message on login." });
      } else if (action === "revoke") {
        await revoke.mutateAsync({ id: user.id });
        toast.success(`Revoked access for ${user.name}`, {
          description: "They will be signed out on their next request and cannot log in again until re-approved.",
        });
      } else if (action === "promote") {
        await promote.mutateAsync({ id: user.id });
        toast.success(`${user.name} is now an administrator`, {
          description: "They will gain admin privileges on their next request.",
        });
      } else {
        await demote.mutateAsync({ id: user.id });
        toast.success(`Removed admin privileges from ${user.name}`, {
          description: "They will lose admin access on their next request.",
        });
      }
      invalidate();
    } catch (err) {
      const e = err as { data?: { error?: string } };
      toast.error("Action failed", { description: e.data?.error ?? "Please try again." });
    } finally {
      setConfirm(null);
    }
  };

  const statusBadge = (s: string) => {
    if (s === "pending") {
      return <span className="px-2 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">Pending</span>;
    }
    if (s === "approved") {
      return <span className="px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">Approved</span>;
    }
    return <span className="px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">Rejected</span>;
  };

  return (
    <>
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <span className="text-sm text-muted-foreground">Filter:</span>
        {(["pending", "approved", "rejected", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setStatusFilter(f)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors capitalize ${
              statusFilter === f
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background text-muted-foreground border-border hover:border-primary"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Users</CardTitle>
          <CardDescription>
            Manage user accounts. Approve guest registrations, and grant or remove administrator privileges. Microsoft 365 users are added automatically the first time they sign in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="h-48 bg-muted animate-pulse rounded-md" />
          ) : !users || users.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">No users in this view.</div>
          ) : (
            <div className="border rounded-md overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Registered</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isSelf = currentUser?.email?.toLowerCase() === u.email.toLowerCase();
                    return (
                    <tr key={u.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">
                        {u.name}
                        {isSelf && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                      </td>
                      <td className="px-4 py-3">{u.email}</td>
                      <td className="px-4 py-3">
                        {u.isTenantUser ? (
                          <span className="px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400">M365</span>
                        ) : (
                          <span className="px-2 py-1 rounded-full text-xs font-medium bg-muted text-muted-foreground">Guest</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {u.isAdmin ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400">
                            <ShieldCheck className="h-3 w-3" /> Admin
                          </span>
                        ) : (
                          <span className="px-2 py-1 rounded-full text-xs font-medium bg-muted text-muted-foreground">User</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {u.isTenantUser ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          statusBadge(u.approvalStatus)
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {new Date(u.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 flex-wrap">
                          {!u.isTenantUser && u.approvalStatus === "pending" && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-green-700 hover:text-green-800 hover:bg-green-50 dark:hover:bg-green-950"
                                onClick={() => handleApprove(u)}
                                disabled={approve.isPending}
                              >
                                <UserCheck className="h-3.5 w-3.5" /> Approve
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-destructive"
                                onClick={() => setConfirm({ action: "reject", user: u })}
                              >
                                <UserX className="h-3.5 w-3.5" /> Reject
                              </Button>
                            </>
                          )}
                          {!u.isTenantUser && u.approvalStatus === "approved" && !u.isAdmin && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-destructive"
                              onClick={() => setConfirm({ action: "revoke", user: u })}
                            >
                              <ShieldOff className="h-3.5 w-3.5" /> Revoke
                            </Button>
                          )}
                          {!u.isTenantUser && u.approvalStatus === "rejected" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-green-700 hover:text-green-800 hover:bg-green-50 dark:hover:bg-green-950"
                              onClick={() => handleApprove(u)}
                              disabled={approve.isPending}
                            >
                              <UserCheck className="h-3.5 w-3.5" /> Approve
                            </Button>
                          )}
                          {u.isAdmin ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-amber-700 hover:text-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950"
                              onClick={() => setConfirm({ action: "demote", user: u })}
                              disabled={isSelf}
                              title={isSelf ? "You cannot remove your own admin privileges" : undefined}
                            >
                              <Shield className="h-3.5 w-3.5" /> Remove admin
                            </Button>
                          ) : (
                            (u.isTenantUser || u.approvalStatus === "approved") && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-purple-700 hover:text-purple-800 hover:bg-purple-50 dark:hover:bg-purple-950"
                                onClick={() => setConfirm({ action: "promote", user: u })}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" /> Make admin
                              </Button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!confirm} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.action === "reject" && `Reject ${confirm.user.name}?`}
              {confirm?.action === "revoke" && `Revoke access for ${confirm.user.name}?`}
              {confirm?.action === "promote" && `Make ${confirm.user.name} an administrator?`}
              {confirm?.action === "demote" && `Remove admin privileges from ${confirm.user.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.action === "reject" && (
                <>
                  This will block <strong>{confirm.user.email}</strong> from signing in. They'll see an
                  "account not approved" message. You can re-approve them later if needed.
                </>
              )}
              {confirm?.action === "revoke" && (
                <>
                  <strong>{confirm.user.email}</strong> will no longer be able to sign in, and any active session
                  will be invalidated on their next request. You can re-approve them later if needed.
                </>
              )}
              {confirm?.action === "promote" && (
                <>
                  <strong>{confirm.user.email}</strong> will gain full administrator access, including the ability to
                  manage rooms, bookings, branding, and other users. You can remove these privileges at any time.
                </>
              )}
              {confirm?.action === "demote" && (
                <>
                  <strong>{confirm.user.email}</strong> will lose access to the admin panel and other administrator
                  capabilities on their next request. You can restore privileges at any time.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); void handleConfirm(); }}
              className={
                confirm?.action === "promote"
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-destructive text-destructive-foreground hover:bg-destructive/90"
              }
            >
              {confirm?.action === "reject" && "Reject"}
              {confirm?.action === "revoke" && "Revoke"}
              {confirm?.action === "promote" && "Make admin"}
              {confirm?.action === "demote" && "Remove admin"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
