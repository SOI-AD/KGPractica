import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./ui/tokens.css";
import "./ui/app.css";
import "./ui/studio.css";
import "./ui/setup.css";
import "./ui/course.css";
import "./ui/skills.css";
import "./ui/learning.css";
import "./ui/teach.css";
import "./ui/panels.css";
import "./ui/elements.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("KGPractica: #root element is missing from index.html");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
