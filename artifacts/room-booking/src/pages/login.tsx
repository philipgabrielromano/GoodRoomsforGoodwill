import { useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useLoginUser } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Building2, Loader2, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { Separator } from "@/components/ui/separator";

// Placeholder for MSAL auth flow
declare global {
  interface Window {
    initiateMicrosoftLogin: () => void;
  }
}
window.initiateMicrosoftLogin = () => {
  toast.info("Microsoft SSO flow would open here", {
    description: "This is a placeholder for the actual MSAL implementation."
  });
};

export default function Login() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  
  const loginMutation = useLoginUser();

  const handleLocalLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    
    try {
      const response = await loginMutation.mutateAsync({ data: { email } });
      login(response.token);
      toast.success("Welcome back", { description: "You have successfully logged in." });
      setLocation("/");
    } catch (error) {
      toast.error("Login failed", { description: "Please check your credentials or register if you are a new guest." });
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md animate-in fade-in zoom-in-95 duration-500">
        <div className="text-center mb-8">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary mb-4">
            <Building2 className="h-6 w-6" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Welcome Back</h1>
          <p className="text-muted-foreground mt-2">Sign in to book a conference room.</p>
        </div>

        <Card className="border-border/50 shadow-xl">
          <CardContent className="pt-6 space-y-4">
            <Button 
              className="w-full bg-[#2F2F2F] hover:bg-[#1f1f1f] text-white h-12 text-md font-medium" 
              onClick={() => window.initiateMicrosoftLogin()}
            >
              <svg className="w-5 h-5 mr-3" viewBox="0 0 21 21" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M10 0H0V10H10V0Z" fill="#F25022"/>
                <path d="M21 0H11V10H21V0Z" fill="#7FBA00"/>
                <path d="M10 11H0V21H10V11Z" fill="#00A4EF"/>
                <path d="M21 11H11V21H21V11Z" fill="#FFB900"/>
              </svg>
              Sign in with Microsoft
            </Button>
            
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <Separator />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-card px-2 text-muted-foreground">Or for external guests</span>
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
              <Button type="submit" className="w-full h-12 text-md font-medium" disabled={loginMutation.isPending}>
                {loginMutation.isPending ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : null}
                Continue as Guest <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </form>
          </CardContent>
          <CardFooter className="flex justify-center border-t p-6 bg-muted/20">
            <p className="text-sm text-muted-foreground">
              Don't have a guest account?{" "}
              <Button variant="link" className="px-1 text-primary" onClick={() => setLocation("/register")}>
                Register here
              </Button>
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
