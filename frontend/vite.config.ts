import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// El frontend nunca ve la API key de Wallbit: todo pasa por el backend (/api).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:3001" },
  },
  preview: {
    port: 4173,
    proxy: { "/api": "http://127.0.0.1:3001" },
  },
});
