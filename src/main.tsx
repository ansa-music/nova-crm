import React from "react";
import ReactDOM from "react-dom/client";
// «Новый вид (бета)»: атрибуты data-ui-beta / data-ui-theme на <html> — до
// первого рендера, чтобы тема не мигала прежней.
import "@/config/uiBeta";
import App from "@/App";
import "@/index.css";
import { initPwa } from "@/utils/pwa";
import { installToastNetworkText } from "@/utils/toastNetworkText";
import { initVisualViewportVars } from "@/utils/visualViewportVars";

// Приложение без магазинов: событие установки и сервис-воркер — до React.
initPwa();
initVisualViewportVars();
installToastNetworkText();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
