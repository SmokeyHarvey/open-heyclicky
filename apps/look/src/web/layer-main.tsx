import React from "react";
import ReactDOM from "react-dom/client";
import "@heyclicky/look-engine/look.css";
import "./layer.css";
import { Layer } from "./Layer";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Layer />
  </React.StrictMode>,
);
