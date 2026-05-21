import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { 
  useGetAdminDashboard,
  useListAdminRooms,
  useListAdminContacts,
  useGetBranding,
  useGetGlobalSettings,
  useUpdateBranding,
  useUpdateGlobalSettings,
  getGetAdminDashboardQueryKey,
  getListAdminRoomsQueryKey
} from "@workspace/api-client-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2, Settings, Users, Building, Paintbrush } from "lucide-react";
import { toast } from "sonner";

export default function Admin() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!authLoading) {
      if (!user) {
        setLocation("/login");
      } else if (!user.isAdmin) {
        setLocation("/");
      }
    }
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user || !user.isAdmin) return null;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Admin Dashboard</h1>
        <p className="text-muted-foreground mt-1">Manage spaces, settings, and platform branding.</p>
      </div>

      <AdminStats />

      <Tabs defaultValue="rooms" className="w-full">
        <TabsList className="grid w-full grid-cols-4 max-w-2xl mb-8">
          <TabsTrigger value="rooms" className="gap-2"><Building className="h-4 w-4" /> Spaces</TabsTrigger>
          <TabsTrigger value="contacts" className="gap-2"><Users className="h-4 w-4" /> Contacts</TabsTrigger>
          <TabsTrigger value="branding" className="gap-2"><Paintbrush className="h-4 w-4" /> Branding</TabsTrigger>
          <TabsTrigger value="settings" className="gap-2"><Settings className="h-4 w-4" /> Settings</TabsTrigger>
        </TabsList>
        
        <TabsContent value="rooms" className="animate-in fade-in">
          <RoomsManager />
        </TabsContent>
        
        <TabsContent value="contacts" className="animate-in fade-in">
          <ContactsManager />
        </TabsContent>
        
        <TabsContent value="branding" className="animate-in fade-in">
          <BrandingManager />
        </TabsContent>
        
        <TabsContent value="settings" className="animate-in fade-in">
          <SettingsManager />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function AdminStats() {
  const { data: dashboard, isLoading } = useGetAdminDashboard();

  if (isLoading) return <div className="h-24 bg-muted animate-pulse rounded-xl" />;
  if (!dashboard) return null;

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      <Card>
        <CardContent className="pt-6">
          <div className="text-2xl font-bold">{dashboard.activeRooms} / {dashboard.totalRooms}</div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">Active Spaces</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <div className="text-2xl font-bold">{dashboard.bookingsToday}</div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">Bookings Today</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <div className="text-2xl font-bold">{dashboard.upcomingBookings}</div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">Upcoming</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <div className="text-2xl font-bold">{dashboard.totalUsers || 0}</div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">Total Users</p>
        </CardContent>
      </Card>
    </div>
  );
}

function RoomsManager() {
  const { data: rooms, isLoading } = useListAdminRooms();

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Spaces Directory</CardTitle>
          <CardDescription>Manage bookable rooms across your organization.</CardDescription>
        </div>
        <Button>Add Space</Button>
      </CardHeader>
      <CardContent>
        {rooms?.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">No rooms configured yet.</div>
        ) : (
          <div className="border rounded-md">
            <table className="w-full text-sm text-left">
              <thead className="bg-muted/50 border-b">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Capacity</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rooms?.map((room) => (
                  <tr key={room.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-3 font-medium">{room.displayName}</td>
                    <td className="px-4 py-3">{room.capacity}</td>
                    <td className="px-4 py-3">{room.building || '-'} {room.floor ? `(Fl ${room.floor})` : ''}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 rounded-full text-xs ${room.active ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400' : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'}`}>
                        {room.active ? 'Active' : 'Offline'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Button variant="ghost" size="sm">Edit</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ContactsManager() {
  const { data: contacts, isLoading } = useListAdminContacts();

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Admin Contacts</CardTitle>
          <CardDescription>People who receive notification emails for bookings.</CardDescription>
        </div>
        <Button>Add Contact</Button>
      </CardHeader>
      <CardContent>
        {contacts?.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">No contacts configured yet.</div>
        ) : (
          <div className="border rounded-md">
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
                {contacts?.map((contact) => (
                  <tr key={contact.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-3 font-medium">{contact.name}</td>
                    <td className="px-4 py-3">{contact.email}</td>
                    <td className="px-4 py-3">{contact.roomId ? `Room ID: ${contact.roomId}` : 'Global'}</td>
                    <td className="px-4 py-3">
                      <Button variant="ghost" size="sm" className="text-destructive">Remove</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function BrandingManager() {
  const { data: branding, isLoading } = useGetBranding();
  const updateBranding = useUpdateBranding();
  
  const [formData, setFormData] = useState({
    appName: "",
    primaryColor: "",
    accentColor1: "",
    accentColor2: ""
  });

  useEffect(() => {
    if (branding) {
      setFormData({
        appName: branding.appName || "",
        primaryColor: branding.primaryColor || "",
        accentColor1: branding.accentColor1 || "",
        accentColor2: branding.accentColor2 || ""
      });
    }
  }, [branding]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateBranding.mutateAsync({ data: formData });
      toast.success("Branding updated successfully");
      window.location.reload(); // Quick way to re-apply CSS vars
    } catch (e) {
      toast.error("Failed to update branding");
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card className="max-w-2xl">
      <form onSubmit={handleSubmit}>
        <CardHeader>
          <CardTitle>Platform Branding</CardTitle>
          <CardDescription>Customize the look and feel of the booking platform.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="appName">Application Name</Label>
            <Input 
              id="appName" 
              value={formData.appName} 
              onChange={e => setFormData(prev => ({ ...prev, appName: e.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="primaryColor">Primary Color (HSL)</Label>
            <Input 
              id="primaryColor" 
              placeholder="24 95% 53%" 
              value={formData.primaryColor} 
              onChange={e => setFormData(prev => ({ ...prev, primaryColor: e.target.value }))}
            />
            <p className="text-xs text-muted-foreground">Format: space-separated HSL values (e.g. "221 83% 53%")</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="accentColor1">Accent Color (HSL)</Label>
            <Input 
              id="accentColor1" 
              placeholder="45 100% 50%" 
              value={formData.accentColor1} 
              onChange={e => setFormData(prev => ({ ...prev, accentColor1: e.target.value }))}
            />
          </div>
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
  
  const [formData, setFormData] = useState({
    defaultBufferMinutes: 0,
    bookingWindowDays: 0,
    minBookingMinutes: 0,
    maxBookingMinutes: 0
  });

  useEffect(() => {
    if (settings) {
      setFormData({
        defaultBufferMinutes: settings.defaultBufferMinutes,
        bookingWindowDays: settings.bookingWindowDays,
        minBookingMinutes: settings.minBookingMinutes,
        maxBookingMinutes: settings.maxBookingMinutes
      });
    }
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateSettings.mutateAsync({ data: formData });
      toast.success("Settings updated successfully");
    } catch (e) {
      toast.error("Failed to update settings");
    }
  };

  if (isLoading) return <div className="h-64 bg-muted animate-pulse rounded-xl" />;

  return (
    <Card className="max-w-2xl">
      <form onSubmit={handleSubmit}>
        <CardHeader>
          <CardTitle>Global Settings</CardTitle>
          <CardDescription>Configure global booking rules.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="buffer">Default Buffer (Minutes)</Label>
              <Input 
                id="buffer" 
                type="number"
                value={formData.defaultBufferMinutes} 
                onChange={e => setFormData(prev => ({ ...prev, defaultBufferMinutes: parseInt(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="window">Booking Window (Days ahead)</Label>
              <Input 
                id="window" 
                type="number"
                value={formData.bookingWindowDays} 
                onChange={e => setFormData(prev => ({ ...prev, bookingWindowDays: parseInt(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="min">Min Booking (Minutes)</Label>
              <Input 
                id="min" 
                type="number"
                value={formData.minBookingMinutes} 
                onChange={e => setFormData(prev => ({ ...prev, minBookingMinutes: parseInt(e.target.value) || 0 }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="max">Max Booking (Minutes)</Label>
              <Input 
                id="max" 
                type="number"
                value={formData.maxBookingMinutes} 
                onChange={e => setFormData(prev => ({ ...prev, maxBookingMinutes: parseInt(e.target.value) || 0 }))}
              />
            </div>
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
