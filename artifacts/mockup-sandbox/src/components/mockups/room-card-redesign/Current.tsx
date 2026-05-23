import './_group.css';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Users, Building, Layers } from "lucide-react";

const room = {
  displayName: "Lincoln Boardroom",
  description: "Executive boardroom with full A/V, video conferencing, and built-in display.",
  capacity: 12,
  building: "HQ — 200 Madison Ave",
  floor: "4",
  active: true,
};

export function Current() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "hsl(var(--background))" }}>
      <div className="w-full max-w-sm">
        <Card
          className="group overflow-hidden border-transparent bg-primary text-primary-foreground hover:ring-2 hover:ring-accent/60 transition-all p-0 gap-0"
          style={{ fontFamily: "var(--app-font-sans)" }}
        >
          <div className="h-2 bg-accent" />
          <CardHeader className="pt-6">
            <div className="flex justify-between items-start gap-2">
              <CardTitle className="text-xl text-primary-foreground group-hover:text-accent transition-colors">
                {room.displayName}
              </CardTitle>
              <Badge className="shrink-0 text-xs bg-secondary text-secondary-foreground border-transparent">
                Available
              </Badge>
            </div>
            <CardDescription className="line-clamp-2 min-h-[40px] text-primary-foreground/70">
              {room.description}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-4 text-sm text-primary-foreground/80">
              <div className="flex items-center gap-1.5">
                <Users className="h-4 w-4" />
                <span>{room.capacity} seats</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Building className="h-4 w-4" />
                <span>{room.building}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Layers className="h-4 w-4" />
                <span>Floor {room.floor}</span>
              </div>
            </div>
          </CardContent>
          <CardFooter className="pb-6">
            <Button className="w-full font-medium bg-secondary text-secondary-foreground hover:bg-secondary/90 border-transparent">
              Book Now
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
