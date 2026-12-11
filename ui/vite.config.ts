declare const process: { env: Record<string, string | undefined> };
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE ?? "/",
  server: { port: 5173 },
  // Two pages in one build: the front door at the site root, and the terminal on its own path. The root address is
  // the one people have been sharing, so it stays the way in and the terminal moves to /terminal/.
  build: {
    rollupOptions: {
      input: {
        index: "index.html",
        terminal: "terminal/index.html",
      },
    },
  },
});
