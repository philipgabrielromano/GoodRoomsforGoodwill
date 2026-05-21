import { useEffect } from "react";
import { useGetBranding } from "@workspace/api-client-react";

export function BrandingProvider({ children }: { children: React.ReactNode }) {
  const { data: branding } = useGetBranding();

  useEffect(() => {
    if (branding) {
      const root = document.documentElement;
      
      if (branding.primaryColor) {
        root.style.setProperty("--primary", branding.primaryColor);
      }
      if (branding.accentColor1) {
        root.style.setProperty("--accent", branding.accentColor1);
      }
      if (branding.accentColor2) {
        root.style.setProperty("--secondary", branding.accentColor2);
      }
      if (branding.appName) {
        document.title = branding.appName;
      }
    }
  }, [branding]);

  return <>{children}</>;
}
