import { useEffect, useMemo, useRef, useState } from "react";
import { Users, X, Search, Loader2 } from "lucide-react";
import { useSearchDirectory, getSearchDirectoryQueryKey } from "@workspace/api-client-react";
import type { AttendeeInput, DirectoryPerson } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface AttendeePickerProps {
  value: AttendeeInput[];
  onChange: (next: AttendeeInput[]) => void;
  organizerEmail?: string;
  id?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AttendeePicker({ value, onChange, organizerEmail, id }: AttendeePickerProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const { data: results, isFetching, error: searchError } = useSearchDirectory(
    { q: debouncedQuery },
    {
      query: {
        queryKey: getSearchDirectoryQueryKey({ q: debouncedQuery }),
        enabled: debouncedQuery.length >= 2,
        staleTime: 30 * 1000,
        retry: false,
      },
    },
  );

  const searchErrorMessage = useMemo(() => {
    if (!searchError) return null;
    const e = searchError as { status?: number; data?: { error?: string; code?: string }; message?: string };
    if (e?.data?.error) return e.data.error;
    if (e?.status === 403) {
      return "Microsoft 365 directory search is not authorized for this app. An admin needs to grant 'User.Read.All' to the GoodRooms app registration in Azure. You can still add attendees by typing their email.";
    }
    return "Couldn't reach the Microsoft 365 directory. You can still add attendees by typing their email.";
  }, [searchError]);

  // Close suggestion list on outside click.
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const existingEmails = useMemo(() => {
    const s = new Set<string>(value.map((a) => a.email.toLowerCase()));
    if (organizerEmail) s.add(organizerEmail.toLowerCase());
    return s;
  }, [value, organizerEmail]);

  const filteredResults: DirectoryPerson[] = useMemo(() => {
    if (!results) return [];
    return results.filter((r) => !existingEmails.has(r.email.toLowerCase()));
  }, [results, existingEmails]);

  const addAttendee = (a: AttendeeInput) => {
    const email = a.email.trim();
    if (!email) return;
    if (existingEmails.has(email.toLowerCase())) return;
    onChange([...value, { ...a, email }]);
  };

  const handleAddFreeEmail = () => {
    const email = query.trim();
    if (!email) return;
    if (!EMAIL_RE.test(email)) return;
    addAttendee({ email, type: "required" });
    setQuery("");
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddFreeEmail();
    }
  };

  const removeAttendee = (email: string) => {
    onChange(value.filter((a) => a.email.toLowerCase() !== email.toLowerCase()));
  };

  const toggleType = (email: string) => {
    onChange(
      value.map((a) =>
        a.email.toLowerCase() === email.toLowerCase()
          ? { ...a, type: a.type === "required" ? "optional" : "required" }
          : a,
      ),
    );
  };

  const trimmed = query.trim();
  const looksLikeEmail = EMAIL_RE.test(trimmed);
  const alreadyAdded = looksLikeEmail && existingEmails.has(trimmed.toLowerCase());

  return (
    <div className="space-y-2" ref={containerRef}>
      <Label htmlFor={id ?? "attendees"} className="flex items-center gap-1.5">
        <Users className="h-3.5 w-3.5 text-primary" /> Attendees (Optional)
      </Label>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((a) => (
            <Badge
              key={a.email}
              variant="outline"
              className="pl-2 pr-1 py-1 gap-1 text-xs font-normal max-w-full"
            >
              <span className="truncate" title={a.email}>
                {a.displayName || a.email}
              </span>
              <button
                type="button"
                onClick={() => toggleType(a.email)}
                className={`px-1.5 py-0 rounded text-[10px] uppercase tracking-wide ${
                  a.type === "required"
                    ? "bg-primary/10 text-primary"
                    : "bg-muted text-muted-foreground"
                }`}
                title="Click to toggle required/optional"
              >
                {a.type === "required" ? "Req" : "Opt"}
              </button>
              <button
                type="button"
                onClick={() => removeAttendee(a.email)}
                className="text-muted-foreground hover:text-destructive p-0.5"
                aria-label={`Remove ${a.email}`}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      <div className="relative">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            id={id ?? "attendees"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder="Search people or type an email…"
            className="pl-8 h-9 text-sm"
            autoComplete="off"
          />
          {isFetching && debouncedQuery.length >= 2 && (
            <Loader2 className="absolute right-2.5 top-2.5 h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
        </div>

        {open && trimmed.length >= 2 && (
          <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-md overflow-hidden">
            {searchErrorMessage && (
              <div className="px-3 py-2 text-xs text-destructive border-b bg-destructive/5 leading-snug">
                {searchErrorMessage}
              </div>
            )}
            {filteredResults.length > 0 && (
              <ul className="max-h-56 overflow-y-auto">
                {filteredResults.map((p) => (
                  <li key={p.email}>
                    <button
                      type="button"
                      onClick={() => {
                        addAttendee({
                          email: p.email,
                          displayName: p.displayName,
                          type: "required",
                        });
                        setQuery("");
                        setOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-muted text-sm"
                    >
                      <div className="font-medium truncate">{p.displayName}</div>
                      <div className="text-xs text-muted-foreground truncate">{p.email}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {looksLikeEmail && !alreadyAdded && (
              <button
                type="button"
                onClick={handleAddFreeEmail}
                className="w-full text-left px-3 py-2 border-t hover:bg-muted text-sm"
              >
                <span className="text-muted-foreground">Add email:</span>{" "}
                <span className="font-medium">{trimmed}</span>
              </button>
            )}

            {filteredResults.length === 0 && !isFetching && !looksLikeEmail && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                No matches. Type a full email address to invite someone outside the directory.
              </div>
            )}
          </div>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground leading-snug">
        Attendees receive an Outlook calendar invite. Click "Req/Opt" to toggle whether their
        attendance is required.
      </p>
    </div>
  );
}

interface AttendeeListProps {
  attendees: Array<{ email: string; displayName?: string | null; type: "required" | "optional" }>;
  compact?: boolean;
}

export function AttendeeList({ attendees, compact }: AttendeeListProps) {
  if (!attendees || attendees.length === 0) return null;

  if (compact) {
    return (
      <div
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        title={attendees.map((a) => `${a.displayName || a.email} (${a.type})`).join("\n")}
      >
        <Users className="h-3.5 w-3.5" />
        <span>
          {attendees.length} attendee{attendees.length !== 1 ? "s" : ""}
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1">
      {attendees.map((a) => (
        <span
          key={a.email}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted text-xs"
          title={`${a.email} (${a.type})`}
        >
          <span className="truncate max-w-[140px]">{a.displayName || a.email}</span>
          {a.type === "optional" && (
            <span className="text-[10px] uppercase text-muted-foreground">opt</span>
          )}
        </span>
      ))}
    </div>
  );
}
