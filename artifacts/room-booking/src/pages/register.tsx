import { useState } from "react";
import { useLocation } from "wouter";
import { useRegisterUser } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";

export default function Register() {
  const [, setLocation] = useLocation();

  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    company: "",
    phone: "",
  });
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const registerMutation = useRegisterUser();

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    try {
      await registerMutation.mutateAsync({
        data: {
          name: formData.name,
          email: formData.email,
          password: formData.password,
          company: formData.company,
          phone: formData.phone || undefined,
        },
      });
      setSubmittedEmail(formData.email);
    } catch (error: unknown) {
      const err = error as { status?: number; data?: { error?: string } };
      if (err.status === 409) {
        toast.error("Email already registered", {
          description: "An account with that email already exists. Try logging in instead.",
        });
      } else {
        toast.error("Registration failed", {
          description: err.data?.error ?? "Please check your details and try again.",
        });
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.id]: e.target.value }));
  };

  if (submittedEmail) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <div className="w-full max-w-md animate-in fade-in slide-in-from-bottom-8 duration-500">
          <Card className="border-border/50 shadow-xl">
            <CardHeader className="text-center space-y-3">
              <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                <Clock className="h-7 w-7" />
              </div>
              <CardTitle className="text-2xl font-bold">Awaiting admin approval</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-muted-foreground text-center">
              <p>
                Thanks for registering, <span className="font-medium text-foreground">{submittedEmail}</span>.
                Your account has been created but cannot be used yet — an administrator needs to approve it first.
              </p>
              <p>
                You'll be able to sign in once an admin reviews and approves your request. Please come back and try
                logging in later.
              </p>
              <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground pt-2">
                <CheckCircle2 className="h-4 w-4 text-green-600" />
                Admins have been notified.
              </div>
            </CardContent>
            <CardFooter className="flex justify-center border-t p-6 bg-muted/20">
              <Button variant="outline" onClick={() => setLocation("/login")}>
                Back to login
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md animate-in fade-in slide-in-from-bottom-8 duration-500">
        <Card className="border-border/50 shadow-xl">
          <CardHeader className="text-center space-y-2">
            <CardTitle className="text-2xl font-bold">Guest Registration</CardTitle>
            <p className="text-muted-foreground text-sm">
              Create an account to book conference rooms. An administrator will review your request before you can
              sign in.
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name">Full Name *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={handleChange}
                  required
                  placeholder="Jane Doe"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Email address *</Label>
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={handleChange}
                  required
                  placeholder="jane@company.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password *</Label>
                <Input
                  id="password"
                  type="password"
                  value={formData.password}
                  onChange={handleChange}
                  required
                  minLength={8}
                  placeholder="At least 8 characters"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="company">
                  Company / Organization{" "}
                  <span className="text-muted-foreground text-xs">(optional)</span>
                </Label>
                <Input
                  id="company"
                  value={formData.company}
                  onChange={handleChange}
                  placeholder="Acme Corp"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone">Phone number (Optional)</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={formData.phone}
                  onChange={handleChange}
                  placeholder="+1 (555) 000-0000"
                />
              </div>
              <Button type="submit" className="w-full mt-4 h-11" disabled={registerMutation.isPending}>
                {registerMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Request Account
              </Button>
            </form>
          </CardContent>
          <CardFooter className="flex justify-center border-t p-6 bg-muted/20">
            <p className="text-sm text-muted-foreground">
              Already have an account?{" "}
              <Button variant="link" className="px-1 text-primary" onClick={() => setLocation("/login")}>
                Log in
              </Button>
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
