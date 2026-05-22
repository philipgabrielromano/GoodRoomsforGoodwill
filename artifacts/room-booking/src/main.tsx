import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { isMsalConfigured, getMsalInstance } from "./lib/msal";

if (isMsalConfigured()) {
  void getMsalInstance().catch((err) => {
    console.error("[MSAL] eager init failed", err);
  });
}

createRoot(document.getElementById("root")!).render(<App />);
