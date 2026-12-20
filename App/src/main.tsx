import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
// Asks the browser not to clear the saved notes and tasks when space runs low or the app goes unused.
void navigator.storage?.persist?.().catch(() => false);
if (import.meta.env.PROD && window.isSecureContext && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {
    window.dispatchEvent(new Event("offline-setup-failed"));
  });
}
