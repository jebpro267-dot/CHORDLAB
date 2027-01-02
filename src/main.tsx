import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { getRouter } from "./router";
import { isNativePlatform } from "./lib/backend";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root element");

createRoot(root).render(<RouterProvider router={getRouter()} />);

if (import.meta.env.PROD && !isNativePlatform() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // ignore registration failure on unsupported origins
    });
  });
}
