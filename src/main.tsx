import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import UserManual from "./UserManual";
import SmartNavigator from "./SmartNavigator";
import "./styles.css";

const isManualWindow = new URLSearchParams(window.location.search).has("manual");
const isSmartNavigatorWindow = new URLSearchParams(window.location.search).has("smartNavigator");
if (isSmartNavigatorWindow) document.body.classList.add("smart-navigator-window");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isManualWindow
      ? <UserManual />
      : isSmartNavigatorWindow
        ? <SmartNavigator />
        : <App />}
  </React.StrictMode>,
);
