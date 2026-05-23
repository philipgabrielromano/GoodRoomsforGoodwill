import './_group.css';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Users, Building, Layers, Monitor, Video, Presentation, Clock, Zap, Info } from "lucide-react";
import { Progress } from "@/components/ui/progress";

const room = {
  displayName: "Lincoln Boardroom",
  description: "Executive boardroom with full A/V, video conferencing, and built-in display.",
  capacity: 12,
  maxCapacity: 20,
  building: "HQ — 200 Madison Ave",
  floor: "4",
  active: true,
  isGraphOnly: false,
  nextFree: "Free now · until 2:30 PM",
};

// 9am to 5pm in 30min slots (16 slots)
const schedule = [
  "free", "free", "busy", "busy", "busy", "free", "free", "free",
  "busy", "busy", "free", "free", "free", "busy", "free", "free"
];

export function Dense() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "hsl(var(--background))" }}>
      <TooltipProvider delayDuration={100}>
        <div className="w-full max-w-sm">
          <Card className="overflow-hidden border-border bg-card text-card-foreground shadow-sm transition-all hover:border-primary/30 hover:shadow-md p-0 gap-0">
            <CardHeader className="p-5 pb-4 space-y-3">
              <div className="flex justify-between items-start gap-2">
                <div className="space-y-1">
                  <CardTitle className="text-lg font-bold leading-none tracking-tight text-foreground">
                    {room.displayName}
                  </CardTitle>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-500">
                    <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    {room.nextFree}
                  </div>
                </div>
                {room.isGraphOnly ? (
                  <Badge variant="outline" className="shrink-0 text-[10px] uppercase font-mono px-1.5 py-0 h-5">M365</Badge>
                ) : (
                  <Badge variant="secondary" className="shrink-0 text-[10px] uppercase font-mono px-1.5 py-0 h-5 bg-secondary/10 text-secondary hover:bg-secondary/20 border-transparent">
                    {room.active ? "Active" : "Offline"}
                  </Badge>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex h-1.5 w-full rounded-sm overflow-hidden bg-muted gap-[1px]">
                  {schedule.map((status, i) => (
                    <div 
                      key={i} 
                      className={`flex-1 ${status === 'busy' ? 'bg-primary/60' : 'bg-transparent'}`} 
                    />
                  ))}
                </div>
                <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                  <span>9am</span>
                  <span>1pm</span>
                  <span>5pm</span>
                </div>
              </div>
            </CardHeader>
            
            <CardContent className="p-5 pt-0 pb-5 space-y-4">
              <div className="grid grid-cols-2 gap-y-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Building className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{room.building}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Layers className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Floor {room.floor}</span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <div className="flex items-center gap-1.5 bg-muted/50 px-2 py-1 rounded border border-border/50">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="cursor-help flex items-center justify-center h-5 w-5 text-foreground/70 hover:text-foreground transition-colors">
                          <Monitor className="h-3.5 w-3.5" />
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="text-xs">Display Screen</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="cursor-help flex items-center justify-center h-5 w-5 text-foreground/70 hover:text-foreground transition-colors">
                          <Video className="h-3.5 w-3.5" />
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="text-xs">Video Conferencing</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="cursor-help flex items-center justify-center h-5 w-5 text-foreground/70 hover:text-foreground transition-colors">
                          <Presentation className="h-3.5 w-3.5" />
                        </div>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="text-xs">Whiteboard</TooltipContent>
                    </Tooltip>
                  </div>
                  <span className="text-[10px] uppercase font-mono tracking-wider ml-1">Amenities</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between items-end text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{room.capacity} seats</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground font-mono">Max {room.maxCapacity}</span>
                </div>
                <Progress value={(room.capacity / room.maxCapacity) * 100} className="h-1.5" />
              </div>
            </CardContent>

            <CardFooter className="p-5 pt-0 gap-2">
              {room.isGraphOnly ? (
                <Button variant="outline" className="w-full text-xs h-9 bg-muted/50 border-dashed" disabled>
                  <Info className="h-3.5 w-3.5 mr-2" />
                  Not in booking system
                </Button>
              ) : (
                <>
                  <Button className="flex-1 text-xs h-9 font-semibold bg-primary text-primary-foreground hover:bg-primary/90 shadow-none">
                    Book Now
                  </Button>
                  <Button variant="secondary" className="flex-none px-3 text-xs h-9 font-medium bg-secondary text-secondary-foreground hover:bg-secondary/90 shadow-none" disabled={!room.active}>
                    <Zap className="h-3 w-3 mr-1.5" />
                    30m
                  </Button>
                </>
              )}
            </CardFooter>
          </Card>
        </div>
      </TooltipProvider>
    </div>
  );
}
