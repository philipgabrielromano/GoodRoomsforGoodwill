import { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useGetBranding } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { MapPin, CalendarDays, LogOut, Settings, User, LayoutGrid } from "lucide-react";

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const { data: branding } = useGetBranding();

  const appName = branding?.appName || "GoodRooms";
  const logoUrl = branding?.logoUrl ?? null;
  const initials = appName
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "??";

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background">
      <header className="sticky top-0 z-50 w-full border-b glass">
        <div className="container flex h-28 items-center justify-between mx-auto px-4 md:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-3 transition-opacity hover:opacity-80">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={`${appName} logo`}
                  className="h-24 max-w-[360px] w-auto object-contain"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-12 w-12 items-center justify-center rounded-md bg-primary text-primary-foreground text-sm font-bold tracking-tight"
                >
                  {initials}
                </span>
              )}
            </Link>

            {user && (
              <nav className="flex items-center gap-1 md:gap-2">
                <Button
                  variant={location === "/" ? "secondary" : "ghost"}
                  size="sm"
                  className="gap-2"
                  onClick={() => setLocation("/")}
                >
                  <MapPin className="h-4 w-4" />
                  <span className="hidden sm:inline">Rooms</span>
                </Button>
                <Button
                  variant={location.startsWith("/bookings") ? "secondary" : "ghost"}
                  size="sm"
                  className="gap-2"
                  onClick={() => setLocation("/bookings")}
                >
                  <CalendarDays className="h-4 w-4" />
                  <span className="hidden sm:inline">My Bookings</span>
                </Button>
                <Button
                  variant={location.startsWith("/schedule") ? "secondary" : "ghost"}
                  size="sm"
                  className="gap-2"
                  onClick={() => setLocation("/schedule")}
                >
                  <LayoutGrid className="h-4 w-4" />
                  <span className="hidden sm:inline">Schedule</span>
                </Button>
                {user.isAdmin && (
                  <Button
                    variant={location.startsWith("/admin") ? "secondary" : "ghost"}
                    size="sm"
                    className="gap-2"
                    onClick={() => setLocation("/admin")}
                  >
                    <Settings className="h-4 w-4" />
                    <span className="hidden sm:inline">Admin</span>
                  </Button>
                )}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex items-center gap-4">
                <div className="hidden md:flex flex-col items-end text-sm">
                  <span className="font-medium leading-none">{user.name}</span>
                  <span className="text-muted-foreground text-xs">{user.email}</span>
                </div>
                <Button variant="outline" size="icon" onClick={() => logout()} title="Logout">
                  <LogOut className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={() => setLocation("/login")}>
                  Log in
                </Button>
                <Button onClick={() => setLocation("/register")}>
                  Sign up
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 container mx-auto px-4 md:px-6 py-8">
        {children}
      </main>
    </div>
  );
}
