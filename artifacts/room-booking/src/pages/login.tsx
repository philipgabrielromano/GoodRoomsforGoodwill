import { useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useLoginUser, useValidateMsToken, useGetBranding } from "@workspace/api-client-react";
import { isMsalConfigured, signInWithMicrosoft } from "@/lib/msal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Building2, Loader2, ArrowRight } from "lucide-react";
import { toast } from "sonner";

export default function Login() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msLoading, setMsLoading] = useState(false);

  const loginMutation = useLoginUser();
  const validateMsToken = useValidateMsToken();
  const { data: branding } = useGetBranding();

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    try {
      const response = await loginMutation.mutateAsync({ data: { email, password } });
      login(response.token);
      toast.success("Welcome back");
      setLocation("/");
    } catch (err: unknown) {
      const e = err as { status?: number; data?: { error?: string; code?: string } };
      const code = e.data?.code;
      if (code === "account_pending") {
        toast.warning("Account awaiting approval", {
          description: "Your account hasn't been approved by an administrator yet. Please check back soon.",
          duration: 10000,
        });
      } else if (code === "account_rejected") {
        toast.error("Account not approved", {
          description: "Your account was not approved. Please contact an administrator.",
          duration: 10000,
        });
      } else if (code === "invalid_credentials" || e.status === 401) {
        toast.error("Invalid email or password", {
          description: "Please check your credentials and try again.",
        });
      } else {
        toast.error("Login failed", {
          description: e.data?.error ?? "Please try again.",
        });
      }
    }
  };

  const handleMicrosoftLogin = async () => {
    if (!isMsalConfigured()) {
      toast.error("Microsoft login is not configured", {
        description:
          "Ask your administrator to set VITE_MS_TENANT_ID and VITE_MS_CLIENT_ID.",
      });
      return;
    }

    setMsLoading(true);
    try {
      const accessToken = await signInWithMicrosoft();
      const response = await validateMsToken.mutateAsync({ data: { accessToken } });
      login(response.token);
      toast.success("Signed in with Microsoft");
      setLocation("/");
    } catch (err) {
      console.error("[MS Login] failed", err);
      const msg = err instanceof Error ? err.message : "Microsoft sign-in failed";
      if (msg.includes("popup_window_error") || msg.includes("user_cancelled")) {
        toast.info("Sign-in cancelled");
      } else {
        toast.error("Microsoft sign-in failed", {
          description: msg,
          duration: 15000,
        });
      }
    } finally {
      setMsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md animate-in fade-in zoom-in-95 duration-500">
        <div className="text-center mb-8">
          {branding?.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.appName || "Logo"}
              className="mx-auto h-36 w-auto mb-6 object-contain"
            />
          ) : (
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary mb-4">
              <Building2 className="h-6 w-6" />
            </div>
          )}
          <h1 className="text-3xl font-bold tracking-tight">Welcome Back</h1>
          <p className="text-muted-foreground mt-2">Sign in to book a conference room.</p>
        </div>

        <Card className="border-border/50 shadow-xl">
          <CardContent className="pt-6 space-y-4">
            <Button
              className="w-full bg-[#2F2F2F] hover:bg-[#1f1f1f] text-white h-12 text-base font-medium"
              onClick={handleMicrosoftLogin}
              disabled={msLoading || validateMsToken.isPending}
            >
              {msLoading || validateMsToken.isPending ? (
                <Loader2 className="w-5 h-5 mr-3 animate-spin" />
              ) : (
                <svg
                  className="w-5 h-5 mr-3"
                  viewBox="0 0 21 21"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M10 0H0V10H10V0Z" fill="#F25022" />
                  <path d="M21 0H11V10H21V0Z" fill="#7FBA00" />
                  <path d="M10 11H0V21H10V11Z" fill="#00A4EF" />
                  <path d="M21 11H11V21H21V11Z" fill="#FFB900" />
                </svg>
              )}
              Sign in with Microsoft
            </Button>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <Separator />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">
                  Or for external guests
                </span>
              </div>
            </div>

            <form onSubmit={handleLocalLogin} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email address</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  className="h-12"
                />
              </div>
              <Button
                type="submit"
                className="w-full h-12 text-base font-medium"
                disabled={loginMutation.isPending}
              >
                {loginMutation.isPending && (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                )}
                Continue as Guest
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </form>
          </CardContent>
          <CardFooter className="flex justify-center border-t p-6 bg-muted/20">
            <p className="text-sm text-muted-foreground">
              Don't have a guest account?{" "}
              <Button
                variant="link"
                className="px-1 text-primary"
                onClick={() => setLocation("/register")}
              >
                Register here
              </Button>
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
