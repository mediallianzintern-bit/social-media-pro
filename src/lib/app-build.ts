// The build this code belongs to (vite.config.ts `define`), and the server's.
// Null where the code was not built by Vite with that setting (the tests).
import { createServerFn } from "@tanstack/react-start";

export const APP_BUILD: string | null =
  typeof __APP_BUILD__ === "string" && __APP_BUILD__ ? __APP_BUILD__ : null;

/** The build the server is running now: after a deploy, the new one. */
export const getServerBuild = createServerFn({ method: "GET" }).handler(async () => ({
  build: APP_BUILD,
}));
