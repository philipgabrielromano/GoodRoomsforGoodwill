import './_group.css';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Users, Building, Layers, ArrowRight } from "lucide-react";

const room = {
  displayName: "The Observatory",
  description: "A bright, glass-walled boardroom with panoramic views. Features a 4K display and advanced acoustic treatments.",
  capacity: 14,
  building: "West Tower",
  floor: "12",
  active: true,
  isGraphOnly: false,
};

export function Visual() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "hsl(var(--background))" }}>
      <style>{`
        .font-playfair { font-family: 'Playfair Display', serif; }
      `}</style>
      <div className="w-full max-w-sm">
        <Card
          className="group overflow-hidden border-transparent shadow-lg bg-card transition-all p-0 gap-0 border border-border"
        >
          {/* Image Header area */}
          <div className="relative h-48 w-full overflow-hidden bg-muted">
            <img 
              src="/images/room-visual.jpg" 
              alt="The Observatory Conference Room"
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
            {/* Gradient Overlay for legibility and aesthetic depth */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
            
            {/* Top right badges floating on image */}
            <div className="absolute top-4 right-4 flex flex-col gap-2 items-end">
              {room.isGraphOnly ? (
                <Badge className="bg-white/90 text-foreground backdrop-blur-sm border-transparent shadow-sm hover:bg-white">
                  M365
                </Badge>
              ) : (
                <Badge 
                  className={`border-transparent backdrop-blur-sm shadow-sm font-medium ${
                    room.active 
                      ? "bg-secondary/90 text-secondary-foreground hover:bg-secondary" 
                      : "bg-black/50 text-white/90 hover:bg-black/60"
                  }`}
                >
                  {room.active ? "Available" : "Offline"}
                </Badge>
              )}
            </div>

            {/* Title pinned to bottom of the image area for dramatic effect */}
            <div className="absolute bottom-0 left-0 w-full p-5 text-white">
              <h3 className="font-playfair text-2xl font-semibold tracking-tight shadow-black drop-shadow-md">
                {room.displayName}
              </h3>
            </div>
          </div>

          {/* Body Content */}
          <CardContent className="pt-5 pb-5 px-5 space-y-4">
            <CardDescription className="line-clamp-2 text-foreground/80 leading-relaxed text-sm">
              {room.description}
            </CardDescription>

            {/* Meta Row - Pill Style Chips */}
            <div className="flex flex-wrap gap-2 pt-1 text-xs">
              <div className="flex items-center gap-1.5 bg-muted/80 text-muted-foreground px-2.5 py-1 rounded-full border border-border/50">
                <Users className="h-3.5 w-3.5" />
                <span className="font-medium">{room.capacity} seats</span>
              </div>
              <div className="flex items-center gap-1.5 bg-muted/80 text-muted-foreground px-2.5 py-1 rounded-full border border-border/50">
                <Building className="h-3.5 w-3.5" />
                <span className="font-medium">{room.building}</span>
              </div>
              <div className="flex items-center gap-1.5 bg-muted/80 text-muted-foreground px-2.5 py-1 rounded-full border border-border/50">
                <Layers className="h-3.5 w-3.5" />
                <span className="font-medium">Fl {room.floor}</span>
              </div>
            </div>
          </CardContent>

          {/* Footer CTA */}
          <CardFooter className="p-5 pt-0">
            {room.isGraphOnly ? (
              <Button
                variant="outline"
                className="w-full bg-transparent border-dashed text-muted-foreground"
                disabled
              >
                Not in system — contact admin
              </Button>
            ) : (
              <Button 
                className="w-full font-medium bg-primary text-primary-foreground hover:bg-primary/90 hover:shadow-md transition-all group/btn h-11"
                disabled={!room.active}
              >
                Book Now
                <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover/btn:translate-x-1" />
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
