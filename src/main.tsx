import React from "react";
import ReactDOM from "react-dom/client";
import App, { applyStoredAccent } from "./App";
import { suppressBrowserBehavior } from "./nativeFeel";

applyStoredAccent();
if (import.meta.env.PROD) suppressBrowserBehavior();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
