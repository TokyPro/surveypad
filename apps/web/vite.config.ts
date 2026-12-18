import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A new version waits until the app is closed: reloading by itself could interrupt a survey.
      registerType: "prompt",
      injectRegister: "script-defer",
      manifest: {
        name: "SurveyPad.ai", short_name: "SurveyPad.ai", lang: "en-GB", display: "standalone", start_url: "/",
        theme_color: "#12695a", background_color: "#f4f6f4",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api/],
        runtimeCaching: [
          { urlPattern: /^https:\/\/fonts\.googleapis\.com\//, handler: "StaleWhileRevalidate", options: { cacheName: "font-css" } },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\//, handler: "CacheFirst",
            options: { cacheName: "fonts", cacheableResponse: { statuses: [0, 200] }, expiration: { maxEntries: 20, maxAgeSeconds: 31_536_000 } },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: { "@surveypad/engine": fileURLToPath(new URL("../../packages/engine/src/index.ts", import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8787", changeOrigin: true } },
  },
  preview: { proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8787", changeOrigin: true } } },
  build: { outDir: "dist", sourcemap: true },
});
