import './_group.css';
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

const room = {
  displayName: "The Conservatory",
  description: "Light-filled meeting space with panoramic city views, acoustic paneling, and a dedicated whiteboard wall.",
  capacity: 8,
  building: "HQ — 200 Madison Ave",
  floor: "12",
  active: true,
  isGraphOnly: false,
};

export function Editorial() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "hsl(var(--background))" }}>
      <div className="w-full max-w-sm">
        <Card className="bg-white border-0 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden rounded-[var(--radius)]" style={{ fontFamily: "var(--app-font-sans)" }}>
          <div className="h-[3px] w-full" style={{ background: "hsl(var(--primary))" }} />
          <CardHeader className="px-6 pt-6 pb-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className={`h-2 w-2 rounded-full ${room.active ? "bg-emerald-500" : "bg-zinc-300"}`} />
                <span className="text-[10px] font-bold tracking-widest uppercase text-zinc-500">
                  {room.active ? "Available" : "Offline"}
                </span>
              </div>
            </div>
            <h2 className="text-3xl text-zinc-900 leading-tight mb-3" style={{ fontFamily: "'Playfair Display', serif", fontWeight: 600 }}>
              {room.displayName}
            </h2>
            <p className="text-sm text-zinc-500 leading-relaxed">
              {room.description}
            </p>
          </CardHeader>

          <CardContent className="px-6 py-0">
            <div className="py-4 border-y border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
              <div className="flex flex-col">
                <span className="uppercase text-[9px] tracking-wider text-zinc-400 mb-1">Seats</span>
                <span className="font-medium text-zinc-700">{room.capacity}</span>
              </div>
              <Separator orientation="vertical" className="h-8 bg-zinc-100" />
              <div className="flex flex-col">
                <span className="uppercase text-[9px] tracking-wider text-zinc-400 mb-1">Floor</span>
                <span className="font-medium text-zinc-700">{room.floor}</span>
              </div>
              <Separator orientation="vertical" className="h-8 bg-zinc-100" />
              <div className="flex flex-col">
                <span className="uppercase text-[9px] tracking-wider text-zinc-400 mb-1">Building</span>
                <span className="font-medium text-zinc-700 truncate max-w-[100px]" title={room.building}>{room.building.split('—')[0].trim()}</span>
              </div>
            </div>
          </CardContent>

          <CardFooter className="px-6 py-6">
            {room.isGraphOnly ? (
               <Button variant="outline" className="w-full font-medium text-zinc-500 border-zinc-200" disabled>
                 Not in booking system
               </Button>
            ) : (
              <Button 
                variant="outline"
                className="w-full font-medium bg-transparent border-zinc-800 text-zinc-800 hover:bg-zinc-800 hover:text-white transition-colors"
                disabled={!room.active}
              >
                Book Now
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
