import './_group.css';
import { Search, MapPin, Users, Hash } from 'lucide-react';
import { Button } from "@/components/ui/button";

const rooms = [
  {
    id: 1,
    displayName: "The Conservatory",
    description: "Light-filled meeting space with panoramic city views and acoustic paneling.",
    capacity: 12,
    building: "HQ — 200 Madison Ave",
    floor: "12",
    status: "available", // available | in-use | offline
    isGraphOnly: false,
  },
  {
    id: 2,
    displayName: "Apollo",
    description: "Standard video-conferencing room with dual screens.",
    capacity: 6,
    building: "HQ — 200 Madison Ave",
    floor: "12",
    status: "in-use",
    isGraphOnly: false,
  },
  {
    id: 3,
    displayName: "Gemini",
    description: "Intimate 1:1 space for private calls or focused work.",
    capacity: 2,
    building: "HQ — 200 Madison Ave",
    floor: "14",
    status: "available",
    isGraphOnly: false,
  },
  {
    id: 4,
    displayName: "The Vault",
    description: "Secure, windowless room for sensitive executive meetings.",
    capacity: 8,
    building: "HQ — 200 Madison Ave",
    floor: "P2",
    status: "offline",
    isGraphOnly: false,
  },
  {
    id: 5,
    displayName: "Williamsburg Boardroom",
    description: "Large presentation space with modular seating and projector.",
    capacity: 24,
    building: "Brooklyn Annex",
    floor: "3",
    status: "available",
    isGraphOnly: false,
  },
  {
    id: 6,
    displayName: "Greenpoint",
    description: "Creative brainstorm room with full whiteboard walls.",
    capacity: 10,
    building: "Brooklyn Annex",
    floor: "3",
    status: "available",
    isGraphOnly: false,
  },
  {
    id: 7,
    displayName: "DUMBO",
    description: "Informal lounge setup with soft seating.",
    capacity: 5,
    building: "Brooklyn Annex",
    floor: "4",
    status: "in-use",
    isGraphOnly: false,
  },
  {
    id: 8,
    displayName: "Design Library",
    description: "Found in Microsoft 365 directory. Ask an admin to add it.",
    capacity: 0,
    building: "HQ — 200 Madison Ave",
    floor: "11",
    status: "offline",
    isGraphOnly: true,
  }
];

export function EditorialDirectory() {
  return (
    <div className="min-h-screen p-8 antialiased" style={{ background: "hsl(var(--background))", fontFamily: "var(--app-font-sans)" }}>
      <div className="mx-auto max-w-6xl">
        {/* Header */}
        <header className="flex items-center justify-between mb-12">
          <div className="flex items-center gap-3">
            <div className="h-6 w-6 rounded-[var(--radius)] flex items-center justify-center" style={{ backgroundColor: "hsl(var(--primary))" }}>
              <div className="h-2 w-2 bg-white rounded-sm" />
            </div>
            <h1 className="text-xl font-black tracking-tight" style={{ color: "hsl(var(--foreground))" }}>
              GoodRooms
            </h1>
          </div>
          
          <div className="relative w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
            <input 
              type="text" 
              placeholder="Search directory..." 
              className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-zinc-200 focus:outline-none focus:ring-2 focus:ring-opacity-50 rounded-[var(--radius)]"
              style={{ '--tw-ring-color': 'hsl(var(--primary))' } as React.CSSProperties}
            />
          </div>
        </header>

        {/* Directory Table */}
        <div className="bg-white rounded-[var(--radius)] shadow-sm border border-zinc-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-zinc-100">
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400 w-32">Status</th>
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400">Space</th>
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400 w-24">Capacity</th>
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400 w-24">Floor</th>
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400 w-48">Location</th>
                  <th className="py-4 px-6 font-bold text-[10px] tracking-widest uppercase text-zinc-400 w-32 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {rooms.map((room, i) => (
                  <tr 
                    key={room.id} 
                    className="group border-b border-zinc-50 last:border-0 transition-colors"
                    style={{
                      backgroundColor: i % 2 === 0 ? "transparent" : "hsla(var(--accent) / 0.05)"
                    }}
                  >
                    <td className="py-4 px-6 align-top">
                      <div className="flex items-center gap-2 mt-1">
                        <div 
                          className="h-2 w-2 rounded-full flex-shrink-0"
                          style={{ 
                            backgroundColor: room.status === 'available' ? "hsl(var(--primary))" : 
                                            room.status === 'in-use' ? "hsl(var(--accent))" : 
                                            "hsl(var(--muted-foreground))" 
                          }}
                        />
                        <span className="text-[10px] font-bold tracking-wider uppercase text-zinc-500">
                          {room.status}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-6 align-top">
                      <div className="font-bold text-base mb-1" style={{ color: "hsl(var(--foreground))" }}>
                        {room.displayName}
                      </div>
                      <div className="text-zinc-500 text-xs leading-relaxed max-w-md">
                        {room.description}
                      </div>
                    </td>
                    <td className="py-4 px-6 align-top text-zinc-600">
                      <div className="flex items-center gap-2 mt-1">
                        <Users className="h-3.5 w-3.5 text-zinc-400" />
                        <span className="font-bold tabular-nums">{room.capacity || '—'}</span>
                      </div>
                    </td>
                    <td className="py-4 px-6 align-top text-zinc-600">
                      <div className="flex items-center gap-2 mt-1">
                        <Hash className="h-3.5 w-3.5 text-zinc-400" />
                        <span className="font-bold tabular-nums">{room.floor}</span>
                      </div>
                    </td>
                    <td className="py-4 px-6 align-top text-zinc-600">
                      <div className="flex items-center gap-2 mt-1">
                        <MapPin className="h-3.5 w-3.5 text-zinc-400" />
                        <span className="truncate max-w-[150px]" title={room.building}>{room.building.split('—')[0].trim()}</span>
                      </div>
                    </td>
                    <td className="py-4 px-6 align-top text-right">
                      <Button 
                        variant="ghost" 
                        size="sm"
                        disabled={room.status === 'offline' || room.isGraphOnly}
                        className="font-bold tracking-wide transition-all border border-transparent rounded-[var(--radius)] hover:border-transparent"
                        style={room.status === 'available' ? {
                          '--tw-hover-bg': 'hsl(var(--secondary))',
                          '--tw-hover-text': 'white'
                        } as React.CSSProperties : {}}
                      >
                        {room.isGraphOnly ? 'External' : room.status === 'in-use' ? 'Waitlist' : 'Book'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        
        {/* Footer/Meta */}
        <div className="mt-6 flex items-center justify-between text-xs text-zinc-400">
          <p>Showing 8 of 42 spaces across 2 buildings</p>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <div className="h-2 w-2 rounded-full" style={{ backgroundColor: "hsl(var(--primary))" }} />
              <span>Available</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="h-2 w-2 rounded-full" style={{ backgroundColor: "hsl(var(--accent))" }} />
              <span>In Use</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="h-2 w-2 rounded-full" style={{ backgroundColor: "hsl(var(--muted-foreground))" }} />
              <span>Offline</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
