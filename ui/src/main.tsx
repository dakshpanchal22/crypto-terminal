import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Shell } from "./Shell";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Shell status={<span id="nav-status" />}><App /></Shell>
  </React.StrictMode>,
);
