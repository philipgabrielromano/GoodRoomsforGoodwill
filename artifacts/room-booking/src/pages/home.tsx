import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useListRooms, useSearchRooms, getSearchRoomsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Search, Loader2, Mail } from "lucide-react";
import { Input } from "@/components/ui/input";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NO_BUILDING = "Other";

type Room = {
  id: number;
  displayName: string;
  description?: string | null;
  capacity: number;
  building?: string | null;
  floor?: string | null;
  active: boolean;
  guestBookable?: boolean;
  mailboxAddress?: string | null;
};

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

  const isLoading = searchEnabled ? searchLoading : allLoading;
  const displayRooms = (searchEnabled ? (searchResults ?? []) : (allRooms ?? [])) as Room[];
  const isEmailSearch = EMAIL_RE.test(debouncedSearch);

  const grouped = useMemo(() => {
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    const map = new Map<string, Room[]>();
    for (const room of displayRooms) {
      const key = (room.building && room.building.trim()) || NO_BUILDING;
      const list = map.get(key) ?? [];
      list.push(room);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => collator.compare(a.displayName, b.displayName));
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === NO_BUILDING) return 1;
      if (b === NO_BUILDING) return -1;
      return collator.compare(a, b);
    });
  }, [displayRooms]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user) return null;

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
        <div className="flex flex-col gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-24 rounded-md bg-muted animate-pulse" />
          ))}
        </div>
      ) : displayRooms.length === 0 ? (
        <div className="text-center py-20 border rounded-md border-dashed bg-card/50">
          <h3 className="text-lg font-medium">No spaces found</h3>
          <p className="text-muted-foreground mt-2">
            {isEmailSearch
              ? "No room with that mailbox address was found. Contact an administrator to add it to the system."
              : "Try adjusting your search query."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-12">
          {grouped.map(([building, rooms], groupIdx) => (
            <section
              key={building}
              className="animate-in fade-in slide-in-from-bottom-4 duration-500 fill-mode-both"
              style={{ animationDelay: `${groupIdx * 60}ms` }}
            >
              <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground/70 mb-3 flex items-center gap-3">
                <span>{building}</span>
                <span className="w-1 h-1 rounded-full bg-muted-foreground/40" />
                <span>{rooms.length} {rooms.length === 1 ? "room" : "rooms"}</span>
              </h3>

              <div className="border-t border-border/70 flex flex-col">
                {rooms.map((room, i) => {
                  const isGraphOnly = room.id === -1;
                  const isAvailable = !isGraphOnly && room.active;
                  const isOffline = !isGraphOnly && !room.active;

                  const stripe = isAvailable
                    ? "bg-primary"
                    : isGraphOnly
                      ? "bg-accent"
                      : "bg-muted";

                  const clickable = isAvailable;

                  return (
                    <div
                      key={isGraphOnly ? room.mailboxAddress ?? `graph-${i}` : room.id}
                      className={`group relative flex flex-col md:flex-row md:items-center gap-6 py-5 border-b border-border/70 transition-colors ${
                        clickable ? "hover:bg-accent/5" : ""
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        className={`absolute left-0 top-0 bottom-0 w-[4px] ${stripe} opacity-80 group-hover:opacity-100 transition-opacity`}
                      />

                      <div className="pl-6 flex-1 pr-4 min-w-0">
                        <div className="flex items-center gap-3 mb-1 flex-wrap">
                          {clickable ? (
                            <button
                              type="button"
                              onClick={() => setLocation(`/rooms/${room.id}`)}
                              className="text-left text-xl md:text-2xl font-black text-foreground tracking-tight truncate hover:text-primary focus:outline-none focus-visible:text-primary transition-colors"
                            >
                              {room.displayName}
                            </button>
                          ) : (
                            <h2 className="text-xl md:text-2xl font-black text-foreground tracking-tight truncate">
                              {room.displayName}
                            </h2>
                          )}
                          {isGraphOnly && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-accent/20 text-foreground/80 inline-flex items-center gap-1">
                              <Mail className="h-3 w-3" /> M365
                            </span>
                          )}
                          {isOffline && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-muted text-muted-foreground">
                              Offline
                            </span>
                          )}
                          {!isGraphOnly && room.guestBookable === false && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
                              M365 only
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground max-w-2xl leading-relaxed line-clamp-2">
                          {room.description || (isGraphOnly
                            ? "Found in Microsoft 365 directory. Ask an admin to add it to the booking system."
                            : "No description provided.")}
                        </p>
                        {isGraphOnly && room.mailboxAddress && (
                          <p className="font-mono text-xs text-muted-foreground/80 mt-1 truncate">
                            {room.mailboxAddress}
                          </p>
                        )}
                      </div>

                      <div className="pl-6 md:pl-0 grid grid-cols-3 gap-6 md:w-[280px] shrink-0">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 mb-0.5">Seats</div>
                          <div className="font-bold text-foreground/80 tabular-nums">
                            {room.capacity > 0 ? room.capacity : "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 mb-0.5">Floor</div>
                          <div className="font-bold text-foreground/80 tabular-nums">
                            {room.floor || "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 mb-0.5">Building</div>
                          <div className="font-bold text-foreground/80 truncate" title={room.building ?? ""}>
                            {room.building ? room.building.split("—")[0].trim() : "—"}
                          </div>
                        </div>
                      </div>

                      <div className="pl-6 md:pl-0 md:w-36 shrink-0 flex md:justify-end">
                        {isGraphOnly ? (
                          <Button
                            variant="outline"
                            disabled
                            className="w-full md:w-auto h-9 text-xs font-bold uppercase tracking-wider"
                            title="Not in booking system — contact admin"
                          >
                            Contact admin
                          </Button>
                        ) : isOffline ? (
                          <Button
                            variant="outline"
                            disabled
                            className="w-full md:w-auto h-9 text-xs font-bold uppercase tracking-wider"
                          >
                            Unavailable
                          </Button>
                        ) : (
                          <Button
                            className="w-full md:w-auto h-9 text-xs font-bold uppercase tracking-wider bg-secondary text-secondary-foreground hover:bg-secondary/90 shadow-sm hover:shadow-md transition-all"
                            onClick={() => setLocation(`/rooms/${room.id}`)}
                          >
                            Book Now
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
