import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { isMsalConfigured, getMsalInstance } from "./lib/msal";

const isMsalPopupCallback =
  !!window.opener &&
  window.opener !== window &&
  (window.location.hash.includes("code=") ||
    window.location.hash.includes("error=") ||
    window.location.search.includes("code=") ||
    window.location.search.includes("error="));

if (isMsalPopupCallback && isMsalConfigured()) {
  // We are inside the MSAL popup window after Microsoft redirected back.
  // Initialize MSAL so it can process the auth response, notify the parent
  // window via BroadcastChannel, and close itself. Do NOT render the React
  // app here — rendering would trigger client-side routing that strips the
  // auth params from the URL before MSAL can read them.
  getMsalInstance().catch((err) => {
    console.error("[MSAL] popup-side init failed", err);
  });
} else {
  if (isMsalConfigured()) {
    void getMsalInstance().catch((err) => {
      console.error("[MSAL] eager init failed", err);
    });
  }
  createRoot(document.getElementById("root")!).render(<App />);
}
