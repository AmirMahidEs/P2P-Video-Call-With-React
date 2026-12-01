import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import path from "path";
import fs from "fs";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    https: {
      cert: fs.readFileSync("./192.168.1.56+2.pem"),
      key: fs.readFileSync("./192.168.1.56+2-key.pem"),
    },
  },
});
