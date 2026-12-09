import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { workerSource } from "./feed/source";
import { App } from "./ui/App";
import "./styles.css";

const seed = Number(new URLSearchParams(location.search).get("seed")) || 7;
const source = workerSource(seed);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App source={source} />
  </StrictMode>,
);
