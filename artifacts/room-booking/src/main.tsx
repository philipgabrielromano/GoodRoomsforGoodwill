import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { isMsalConfigured, getMsalInstance } from "./lib/msal";

const url = window.location.href;
const hasMsalAuthResponse =
  /[#?&](code|error)=/.test(url) && /[#?&]state=/.test(url);

if (hasMsalAuthResponse) {
  // The popup landed here after the Microsoft redirect. Hand the URL over to
  // MSAL's redirect bridge so it can broadcast the auth response to the
  // opener window via BroadcastChannel and close this popup. We must NOT
  // render the React app — client-side routing would strip the auth params
  // before MSAL reads them.
  import("@azure/msal-browser/redirect-bridge")
    .then(({ broadcastResponseToMainFrame }) =>
      broadcastResponseToMainFrame(),
    )
    .catch((err) => {
      console.error("[MSAL] redirect bridge failed", err);
    });
} else {
  if (isMsalConfigured()) {
    void getMsalInstance().catch((err) => {
      console.error("[MSAL] eager init failed", err);
    });
  }
  createRoot(document.getElementById("root")!).render(<App />);
}
