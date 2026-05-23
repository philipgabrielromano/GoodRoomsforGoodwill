import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useListRooms, useSearchRooms, getSearchRoomsQueryKey } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Users, Building, Layers, Search, Loader2, Mail } from "lucide-react";
import { Input } from "@/components/ui/input";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Home() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const { data: allRooms, isLoading: allLoading } = useListRooms();
  const searchEnabled = debouncedSearch.length >= 2;
  const { data: searchResults, isLoading: searchLoading } = useSearchRooms(
    { q: debouncedSearch },
    {
      query: {
        queryKey: getSearchRoomsQueryKey({ q: debouncedSearch }),
        enabled: searchEnabled,
      },
    },
  );

  useEffect(() => {
    if (!authLoading && !user) setLocation("/login");
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user) return null;

  const isLoading = searchEnabled ? searchLoading : allLoading;

  // When searching, use API results; otherwise show all rooms with client-side filter removed
  const displayRooms = searchEnabled
    ? (searchResults ?? [])
    : (allRooms ?? []);

  const isEmailSearch = EMAIL_RE.test(debouncedSearch);

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Available Spaces</h1>
          <p className="text-muted-foreground mt-1">Find and book a conference room for your next meeting.</p>
        </div>
        <div className="relative w-full md:w-80">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search rooms or type mailbox address…"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {isEmailSearch && searchEnabled && (
        <p className="text-xs text-muted-foreground -mt-4">
          Searching Microsoft Places directory for <span className="font-mono">{debouncedSearch}</span>…
        </p>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className="h-64 rounded-xl bg-muted animate-pulse" />
          ))}
        </div>
      ) : displayRooms.length === 0 ? (
        <div className="text-center py-20 border rounded-xl border-dashed bg-card/50">
          <h3 className="text-lg font-medium">No spaces found</h3>
          <p className="text-muted-foreground mt-2">
            {isEmailSearch
              ? "No room with that mailbox address was found. Contact an administrator to add it to the system."
              : "Try adjusting your search query."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {displayRooms.map((room, i) => {
            const isGraphOnly = room.id === -1;
            return (
              <Card
                key={isGraphOnly ? room.mailboxAddress : room.id}
                className="group overflow-hidden border-transparent bg-primary text-primary-foreground hover:ring-2 hover:ring-accent/60 transition-all animate-in fade-in slide-in-from-bottom-8 fill-mode-both p-0 gap-0"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="h-2 bg-secondary" />
                <CardHeader className="pt-6">
                  <div className="flex justify-between items-start gap-2">
                    <CardTitle className="text-xl text-primary-foreground group-hover:text-accent transition-colors">{room.displayName}</CardTitle>
                    {isGraphOnly ? (
                      <Badge variant="outline" className="shrink-0 text-xs bg-transparent border-primary-foreground/30 text-primary-foreground">
                        <Mail className="h-3 w-3 mr-1" />
                        M365
                      </Badge>
                    ) : (
                      <Badge
                        className={`shrink-0 text-xs ${
                          room.active
                            ? "bg-secondary text-secondary-foreground border-transparent"
                            : "bg-primary-foreground/10 text-primary-foreground/70 border-primary-foreground/20"
                        }`}
                      >
                        {room.active ? "Available" : "Offline"}
                      </Badge>
                    )}
                  </div>
                  <CardDescription className="line-clamp-2 min-h-[40px] text-primary-foreground/70">
                    {room.description || (isGraphOnly ? "Found in Microsoft 365 directory. Ask an admin to add it to the booking system." : "No description provided.")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-4 text-sm text-primary-foreground/80">
                    {room.capacity > 0 && (
                      <div className="flex items-center gap-1.5">
                        <Users className="h-4 w-4" />
                        <span>{room.capacity} seats</span>
                      </div>
                    )}
                    {room.building && (
                      <div className="flex items-center gap-1.5">
                        <Building className="h-4 w-4" />
                        <span>{room.building}</span>
                      </div>
                    )}
                    {room.floor && (
                      <div className="flex items-center gap-1.5">
                        <Layers className="h-4 w-4" />
                        <span>Floor {room.floor}</span>
                      </div>
                    )}
                    {isGraphOnly && (
                      <div className="flex items-center gap-1.5 font-mono text-xs">
                        <Mail className="h-4 w-4" />
                        <span>{room.mailboxAddress}</span>
                      </div>
                    )}
                  </div>
                </CardContent>
                <CardFooter className="pb-6">
                  {isGraphOnly ? (
                    <Button
                      variant="outline"
                      className="w-full bg-transparent border-primary-foreground/30 text-primary-foreground/70 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                      disabled
                    >
                      Not in booking system — contact admin
                    </Button>
                  ) : (
                    <Button
                      className="w-full font-medium bg-secondary text-secondary-foreground hover:bg-secondary/90 border-transparent"
                      disabled={!room.active}
                      onClick={() => setLocation(`/rooms/${room.id}`)}
                    >
                      Book Now
                    </Button>
                  )}
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
