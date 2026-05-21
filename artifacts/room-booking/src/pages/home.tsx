import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useListRooms } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Users, Building, Layers, Search, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useState } from "react";

export default function Home() {
  const { user, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  
  const { data: rooms, isLoading: roomsLoading } = useListRooms();

  useEffect(() => {
    if (!authLoading && !user) {
      setLocation("/login");
    }
  }, [user, authLoading, setLocation]);

  if (authLoading) return <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!user) return null;

  const filteredRooms = rooms?.filter(room => 
    room.displayName.toLowerCase().includes(search.toLowerCase()) || 
    room.description?.toLowerCase().includes(search.toLowerCase()) ||
    room.building?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Available Spaces</h1>
          <p className="text-muted-foreground mt-1">Find and book a conference room for your next meeting.</p>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search rooms, buildings..." 
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {roomsLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className="h-64 rounded-xl bg-muted animate-pulse" />
          ))}
        </div>
      ) : filteredRooms?.length === 0 ? (
        <div className="text-center py-20 border rounded-xl border-dashed bg-card/50">
          <h3 className="text-lg font-medium">No spaces found</h3>
          <p className="text-muted-foreground mt-2">Try adjusting your search query.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredRooms?.map((room, i) => (
            <Card key={room.id} className="group overflow-hidden border-border/50 hover:border-primary/50 transition-colors animate-in fade-in slide-in-from-bottom-8 fill-mode-both" style={{ animationDelay: `${i * 50}ms` }}>
              <div className="h-2 bg-gradient-to-r from-primary to-accent" />
              <CardHeader>
                <div className="flex justify-between items-start">
                  <CardTitle className="text-xl group-hover:text-primary transition-colors">{room.displayName}</CardTitle>
                  <Badge variant={room.active ? "default" : "secondary"}>
                    {room.active ? "Available" : "Offline"}
                  </Badge>
                </div>
                <CardDescription className="line-clamp-2 min-h-[40px]">
                  {room.description || "No description provided."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <Users className="h-4 w-4" />
                    <span>{room.capacity} seats</span>
                  </div>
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
                </div>
              </CardContent>
              <CardFooter>
                <Button 
                  className="w-full font-medium" 
                  disabled={!room.active}
                  onClick={() => setLocation(`/rooms/${room.id}`)}
                >
                  Book Now
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
