import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps asset paths relative, so the build works on Amplify Hosting,
// in a sub-folder, or opened from any static host.
export default defineConfig({
  plugins: [react()],
  base: "./",
});
