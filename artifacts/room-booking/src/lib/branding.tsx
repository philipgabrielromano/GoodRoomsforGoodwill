import { useEffect } from "react";
import { useGetBranding } from "@workspace/api-client-react";

const HSL_RE = /^\s*(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%\s*$/;
function isValidHsl(v: string | null | undefined): v is string {
  if (!v) return false;
  const m = HSL_RE.exec(v);
  if (!m) return false;
  const h = Number(m[1]), s = Number(m[2]), l = Number(m[3]);
  return h >= 0 && h <= 360 && s >= 0 && s <= 100 && l >= 0 && l <= 100;
}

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
      
      if (isValidHsl(branding.primaryColor)) {
        root.style.setProperty("--primary", branding.primaryColor);
      }
      if (isValidHsl(branding.accentColor1)) {
        root.style.setProperty("--accent", branding.accentColor1);
      }
      if (isValidHsl(branding.accentColor2)) {
        root.style.setProperty("--secondary", branding.accentColor2);
      }
      if (isValidHsl(branding.backgroundColor)) {
        root.style.setProperty("--background", branding.backgroundColor);
      }
      if (branding.appName) {
        document.title = branding.appName;
      }
      updateFavicon(branding.logoUrl ?? null);
    }
  }, [branding]);

  return <>{children}</>;
}
