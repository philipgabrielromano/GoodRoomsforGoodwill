import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useListBookings, useCancelBooking, useCancelBookingSeries, getListBookingsQueryKey, getGetRoomStatsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar, Clock, MapPin, Loader2, XCircle, Repeat } from "lucide-react";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

export default function Bookings() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  
  const { data: bookings, isLoading: bookingsLoading } = useListBookings({
    query: {
      queryKey: getListBookingsQueryKey(),
      enabled: !!user,
    }
  });

  const cancelMutation = useCancelBooking();
  const cancelSeriesMutation = useCancelBookingSeries();

  useEffect(() => {
    if (!authLoading && !user) {
      setLocation("/login");
    }
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user) return null;

  const handleCancel = async (id: number) => {
    try {
      await cancelMutation.mutateAsync({ id });
      toast.success("Booking cancelled successfully");
      queryClient.invalidateQueries({ queryKey: getListBookingsQueryKey() });
    } catch (e) {
      toast.error("Failed to cancel booking");
    }
  };

  const handleCancelSeries = async (id: number) => {
    try {
      await cancelSeriesMutation.mutateAsync({ id });
      toast.success("Recurring series cancelled", { description: "All future occurrences have been removed." });
      queryClient.invalidateQueries({ queryKey: getListBookingsQueryKey() });
    } catch (e) {
      toast.error("Failed to cancel series");
    }
  };

  const upcomingBookings = bookings?.filter(b => b.status === "confirmed" && new Date(b.endAt) > new Date()) || [];
  const pastBookings = bookings?.filter(b => b.status === "cancelled" || new Date(b.endAt) <= new Date()) || [];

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
                      {format(parseISO(booking.startAt), "EEEE, MMMM d, yyyy")}
                    </div>
                    <div className="flex items-center gap-2 pl-6">
                      <Clock className="h-4 w-4" />
                      {format(parseISO(booking.startAt), "h:mm a")} - {format(parseISO(booking.endAt), "h:mm a")}
                    </div>
                    <div className="pl-6 pt-1 text-xs">
                      Setup: <span className="capitalize">{booking.setupConfig.replace("-", " ")}</span> • {booking.seatsNeeded} seats
                    </div>
                  </div>
                  
                  <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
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
                            Are you sure you want to cancel your reservation for {booking.roomName} on {format(parseISO(booking.startAt), "MMM d")}?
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
                  <div>{format(parseISO(booking.startAt), "MMM d, yyyy")} • {format(parseISO(booking.startAt), "h:mm a")} - {format(parseISO(booking.endAt), "h:mm a")}</div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
