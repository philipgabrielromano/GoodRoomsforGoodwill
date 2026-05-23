import './_group.css';
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Search, MapPin, Users } from "lucide-react";
import { Input } from "@/components/ui/input";

const rooms = [
  {
    id: 1,
    displayName: "The Conservatory",
    description: "Light-filled meeting space with panoramic city views, acoustic paneling, and a dedicated whiteboard wall.",
    capacity: 8,
    building: "HQ — 200 Madison Ave",
    floor: "12",
    active: true,
    isGraphOnly: false,
    highlight: "Reserved by you next"
  },
  {
    id: 2,
    displayName: "The Vault",
    description: "Secure, soundproof room designed for confidential board meetings and high-stakes negotiations.",
    capacity: 12,
    building: "HQ — 200 Madison Ave",
    floor: "4",
    active: true,
    isGraphOnly: false,
  },
  {
    id: 3,
    displayName: "Studio A",
    description: "Creative brainstorming space featuring standing desks, pin-up boards, and modular seating.",
    capacity: 6,
    building: "Brooklyn Annex",
    floor: "2",
    active: false,
    isGraphOnly: false,
  },
  {
    id: 4,
    displayName: "Grand Boardroom",
    description: "Premium executive boardroom with integrated video conferencing and rich wood finishes.",
    capacity: 24,
    building: "HQ — 200 Madison Ave",
    floor: "15",
    active: true,
    isGraphOnly: false,
    highlight: "Popular today"
  },
  {
    id: 5,
    displayName: "Nook 4",
    description: "Intimate focus room for 1:1s or quiet independent work. Includes monitor display.",
    capacity: 2,
    building: "Brooklyn Annex",
    floor: "3",
    active: true,
    isGraphOnly: true,
  },
  {
    id: 6,
    displayName: "The Gallery",
    description: "Multi-purpose presentation area with tiered seating and projector setup.",
    capacity: 18,
    building: "HQ — 200 Madison Ave",
    floor: "1",
    active: true,
    isGraphOnly: false,
  }
];

export function EditorialRefined() {
  return (
    <div className="min-h-screen p-8" style={{ background: "hsl(var(--background))", fontFamily: "var(--app-font-sans)" }}>
      {/* Header */}
      <header className="mb-12 flex justify-between items-center max-w-7xl mx-auto">
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 rounded-[var(--radius)]" style={{ backgroundColor: "hsl(var(--primary))" }} />
          <h1 className="font-black text-xl tracking-tight text-foreground">GoodRooms</h1>
        </div>
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Search spaces..." className="pl-9 bg-card border-border shadow-sm rounded-[var(--radius)]" />
        </div>
      </header>

      <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {rooms.map(room => (
          <Card key={room.id} className="bg-white border-0 shadow-sm overflow-hidden rounded-[var(--radius)] group hover:shadow-md transition-all duration-300 relative flex flex-col">
            {/* Top accent rule */}
            <div className="h-[4px] w-full" style={{ backgroundColor: "hsl(var(--primary))" }} />
            
            <CardHeader className="px-6 pt-6 pb-4">
              <div className="flex items-center justify-between mb-4 h-6">
                <div className="flex items-center gap-2">
                  <div className={`h-2 w-2 rounded-full ${room.active ? "" : "bg-muted-foreground"}`} style={room.active ? { backgroundColor: "hsl(var(--primary))" } : {}} />
                  <span className="text-[10px] font-bold tracking-widest uppercase text-muted-foreground">
                    {room.active ? "Available" : "Offline"}
                  </span>
                </div>
                {room.highlight && (
                  <span className="px-2.5 py-1 text-[10px] font-bold tracking-wider uppercase rounded-full" style={{ backgroundColor: "hsl(var(--accent))", color: "hsl(var(--accent-foreground))" }}>
                    {room.highlight}
                  </span>
                )}
              </div>

              <h2 className="text-[26px] text-foreground font-black tracking-tight leading-none mb-3 group-hover:underline decoration-2 underline-offset-4" style={{ textDecorationColor: "hsl(var(--primary))" }}>
                {room.displayName}
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed line-clamp-2 min-h-[40px]">
                {room.description}
              </p>
            </CardHeader>

            <CardContent className="px-6 py-0 flex-1">
              <div className="py-4 border-y border-border flex items-center justify-between text-xs text-muted-foreground">
                <div className="flex flex-col gap-1 w-1/3">
                  <span className="uppercase text-[9px] font-bold tracking-wider flex items-center gap-1"><Users className="w-3 h-3" /> Seats</span>
                  <span className="font-black text-foreground tabular-nums text-sm">{room.capacity}</span>
                </div>
                <Separator orientation="vertical" className="h-10 bg-border" />
                <div className="flex flex-col gap-1 px-4 w-1/3">
                  <span className="uppercase text-[9px] font-bold tracking-wider" style={{ color: "hsl(var(--secondary))" }}>Floor</span>
                  <span className="font-black text-foreground text-sm">{room.floor}</span>
                </div>
                <Separator orientation="vertical" className="h-10 bg-border" />
                <div className="flex flex-col gap-1 w-1/3 pl-4">
                  <span className="uppercase text-[9px] font-bold tracking-wider flex items-center gap-1"><MapPin className="w-3 h-3"/> Building</span>
                  <span className="font-black text-foreground truncate text-sm" title={room.building}>{room.building.split('—')[0].trim()}</span>
                </div>
              </div>
            </CardContent>

            <CardFooter className="px-6 py-6 mt-auto">
              {room.isGraphOnly ? (
                <Button variant="outline" className="w-full font-bold text-muted-foreground border-border shadow-none" disabled>
                  Not in booking system
                </Button>
              ) : (
                <Button 
                  className="w-full font-bold transition-all shadow-none"
                  style={room.active ? { backgroundColor: "hsl(var(--secondary))", color: "hsl(var(--secondary-foreground))" } : {}}
                  disabled={!room.active}
                >
                  Book Now
                </Button>
              )}
            </CardFooter>
          </Card> 
        ))}
      </div>
    </div>
  );
}
