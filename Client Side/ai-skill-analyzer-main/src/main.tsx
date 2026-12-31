import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { wakeApi } from "./lib/api";
import App from "./App";
import "./styles/elevatr.css";
import "./tools.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

void wakeApi();
