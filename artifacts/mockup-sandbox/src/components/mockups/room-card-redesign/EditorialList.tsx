import './_group.css';
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import React from "react";

const rooms = [
  {
    id: 1,
    displayName: "The Conservatory",
    description: "Light-filled meeting space with panoramic city views, acoustic paneling, and a dedicated whiteboard wall.",
    capacity: 12,
    building: "HQ — 200 Madison Ave",
    floor: "12",
    status: "available"
  },
  {
    id: 2,
    displayName: "The Library",
    description: "Quiet, book-lined room ideal for focused deep work or intimate 1:1 conversations.",
    capacity: 4,
    building: "HQ — 200 Madison Ave",
    floor: "12",
    status: "in-use"
  },
  {
    id: 3,
    displayName: "Boardroom A",
    description: "Premium executive boardroom equipped with dual 85-inch displays and advanced telepresence.",
    capacity: 18,
    building: "HQ — 200 Madison Ave",
    floor: "14",
    status: "offline",
    isGraphOnly: true
  },
  {
    id: 4,
    displayName: "The Workshop",
    description: "Flexible creative space with modular seating, sticky walls, and dual projectors.",
    capacity: 24,
    building: "Brooklyn Annex",
    floor: "2",
    status: "available"
  },
  {
    id: 5,
    displayName: "Studio East",
    description: "Standard mid-size meeting room with natural light and basic AV setup.",
    capacity: 8,
    building: "Brooklyn Annex",
    floor: "3",
    status: "available"
  },
  {
    id: 6,
    displayName: "The Vault",
    description: "Secure, soundproofed room for confidential discussions. No windows.",
    capacity: 6,
    building: "Brooklyn Annex",
    floor: "B1",
    status: "in-use"
  }
];

export function EditorialList() {
  const groupedRooms = rooms.reduce((acc, room) => {
    if (!acc[room.building]) acc[room.building] = [];
    acc[room.building].push(room);
    return acc;
  }, {} as Record<string, typeof rooms>);

  return (
    <div className="min-h-screen text-slate-900 pb-20" style={{ background: "hsl(var(--background))", fontFamily: "var(--app-font-sans)" }}>
      {/* Header */}
      <header className="px-8 py-6 border-b border-slate-200/60 sticky top-0 bg-[hsl(var(--background))]/90 backdrop-blur z-10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-[2px] bg-primary flex items-center justify-center">
            <div className="w-2 h-2 bg-white rounded-full" />
          </div>
          <span className="font-black text-lg tracking-tight text-foreground">GoodRooms</span>
        </div>
        <div className="relative w-64 hidden md:block">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input 
            placeholder="Search spaces..." 
            className="pl-9 bg-white/50 border-slate-200 focus-visible:ring-primary rounded-[var(--radius)] h-9 text-sm font-medium"
          />
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto mt-12 px-8">
        {Object.entries(groupedRooms).map(([building, bRooms]) => (
          <div key={building} className="mb-16 animate-in fade-in slide-in-from-bottom-4 duration-700 fill-mode-both">
            <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-4 flex items-center gap-3">
              <span>{building}</span>
              <span className="w-1 h-1 rounded-full bg-slate-300" />
              <span>{bRooms.length} rooms</span>
            </h3>
            
            <div className="border-t border-slate-200/70 flex flex-col">
              {bRooms.map((room) => {
                const isAvailable = room.status === "available";
                const isInUse = room.status === "in-use";
                const isOffline = room.status === "offline";
                
                let stripeColor = "bg-slate-200";
                if (isAvailable) stripeColor = "bg-primary";
                if (isInUse) stripeColor = "bg-accent";

                return (
                  <div 
                    key={room.id}
                    className="group relative flex flex-col md:flex-row md:items-center gap-6 py-6 border-b border-slate-200/70 hover:bg-[#FDFBF7] transition-colors"
                  >
                    {/* Status Stripe */}
                    <div className={`absolute left-0 top-0 bottom-0 w-[4px] ${stripeColor} opacity-80 group-hover:opacity-100 transition-opacity`} />
                    
                    {/* Left: Info */}
                    <div className="pl-6 flex-1 pr-4">
                      <div className="flex items-center gap-3 mb-1">
                        <h2 className="text-2xl font-black text-foreground tracking-tight">
                          {room.displayName}
                        </h2>
                        {isInUse && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-accent/20 text-yellow-800">
                            In Use
                          </span>
                        )}
                        {isOffline && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-500">
                            Offline
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-500 max-w-lg leading-relaxed">
                        {room.description}
                      </p>
                    </div>

                    {/* Center: Metadata Grid */}
                    <div className="pl-6 md:pl-0 grid grid-cols-3 gap-8 md:w-[320px] shrink-0">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Seats</div>
                        <div className="font-bold text-slate-700 tabular-nums">{room.capacity}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Floor</div>
                        <div className="font-bold text-slate-700 tabular-nums">{room.floor}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Building</div>
                        <div className="font-bold text-slate-700 truncate" title={room.building}>
                          {room.building.split('—')[0].trim()}
                        </div>
                      </div>
                    </div>

                    {/* Right: CTA */}
                    <div className="pl-6 md:pl-0 md:w-32 shrink-0 flex md:justify-end">
                      {isOffline ? (
                        <Button 
                          variant="outline" 
                          disabled 
                          className="w-full md:w-auto h-9 text-xs font-bold uppercase tracking-wider rounded-[var(--radius)]"
                        >
                          Unavailable
                        </Button>
                      ) : (
                        <Button 
                          className={`w-full md:w-auto h-9 text-xs font-bold uppercase tracking-wider rounded-[var(--radius)] text-secondary-foreground shadow-sm hover:shadow-md transition-all ${isAvailable ? 'bg-secondary hover:bg-secondary/90' : 'bg-slate-800 hover:bg-slate-700'}`}
                        >
                          Book Now
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </main>
    </div>
  );
}
