import { useEffect } from "react";
import { useGetBranding } from "@workspace/api-client-react";

const DEFAULT_FAVICON_HREF = `${import.meta.env.BASE_URL}favicon.svg`;
const DEFAULT_FAVICON_TYPE = "image/svg+xml";

function updateFavicon(logoUrl: string | null) {
  if (typeof document === "undefined") return;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  if (logoUrl) {
    if (link.getAttribute("href") !== logoUrl) {
      link.removeAttribute("type");
      link.href = logoUrl;
    }
  } else {
    if (link.getAttribute("href") !== DEFAULT_FAVICON_HREF) {
      link.type = DEFAULT_FAVICON_TYPE;
      link.href = DEFAULT_FAVICON_HREF;
    }
  }
}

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
      updateFavicon(branding.logoUrl ?? null);
    }
  }, [branding]);

  return <>{children}</>;
}
