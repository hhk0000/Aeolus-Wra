import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./features/wind-workspace/workspace.css";
import "./styles.css";
import "./design-system.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
