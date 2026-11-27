import type { AppType } from "@acs/server";
import { hc } from "hono/client";

/** サーバー API の型付きクライアント。型は apps/server から共有される。 */
export const api = hc<AppType>(location.origin).api;
