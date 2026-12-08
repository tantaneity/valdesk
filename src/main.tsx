import React from "react";
import ReactDOM from "react-dom/client";
import App, { applyStoredAccent } from "./App";

applyStoredAccent();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
