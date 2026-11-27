import { describe, expect, test } from "bun:test";
import { loadEnv } from "./env";

const DATABASE_URL = "postgresql://acs:acs@localhost:5432/acs";

describe("env", () => {
  test("既定では 127.0.0.1 で待ち受け、画面は配信しない", () => {
    const env = loadEnv({ DATABASE_URL });
    expect(env.HOST).toBe("127.0.0.1");
    expect(env.PORT).toBe(3000);
    expect(env.KIOSK_DIST_DIR).toBeUndefined();
  });

  test("HOST と KIOSK_DIST_DIR を指定できる。空の KIOSK_DIST_DIR は指定なしと同じ", () => {
    const env = loadEnv({ DATABASE_URL, HOST: "0.0.0.0", KIOSK_DIST_DIR: "/app/kiosk" });
    expect(env.HOST).toBe("0.0.0.0");
    expect(env.KIOSK_DIST_DIR).toBe("/app/kiosk");
    expect(loadEnv({ DATABASE_URL, KIOSK_DIST_DIR: " " }).KIOSK_DIST_DIR).toBeUndefined();
  });

  test("空の HOST や DATABASE_URL がないときは起動しない", () => {
    expect(() => loadEnv({ DATABASE_URL, HOST: "" })).toThrow("環境変数が不正です");
    expect(() => loadEnv({})).toThrow("環境変数が不正です");
  });
});
