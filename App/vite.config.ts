import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
const local = { host: "127.0.0.1", port: 0, strictPort: true };
export default defineConfig({ plugins: [react()], build: { manifest: true }, server: local, preview: local });
