import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// No browser-style popups inside the app: no right-click menu (except in text
// fields, for copy/paste), no print dialog, find bar, reload or devtools keys.
if (!import.meta.env.DEV) {
  window.addEventListener("contextmenu", (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest("input, textarea, [contenteditable=true]")) e.preventDefault();
  });
  window.addEventListener(
    "keydown",
    (e) => {
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (k === "f5" || k === "f7" || (ctrl && ["p", "f", "g", "r", "u", "j"].includes(k)) || (ctrl && e.shiftKey && ["i", "c"].includes(k))) {
        e.preventDefault();
      }
    },
    true,
  );
}
