import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const desktop = resolve(process.env.XBPM_DESKTOP_DIR ?? "../xbpm-desktop", "src");

export default defineConfig({
  resolve: {
    alias: {
      "@desktop": desktop,
      "@shared": resolve(desktop, "shared"),
    },
  },
  server: { fs: { allow: [".", desktop] } },
  test: { environment: "node", testTimeout: 15_000 },
});
