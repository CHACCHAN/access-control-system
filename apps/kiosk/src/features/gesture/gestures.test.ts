/// <reference types="bun" />

import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "@acs/contracts";
import { isStatusGesture, statusOf } from "./gestures";

const map = DEFAULT_SETTINGS.gesture.statusMap;

describe("手の形と状態の割り当て", () => {
  test("親指を上も、グー・チョキ・パーと同じく割り当てられる(既定は割り当てなし)", () => {
    expect(map.thumbsUp).toBe("none");
    expect(statusOf(map, "thumbsUp")).toBeNull();
    expect(statusOf({ ...map, thumbsUp: "present" }, "thumbsUp")).toBe("present");
  });

  test("割り当てた状態を返し、割り当てなしは null", () => {
    expect(statusOf(map, "rock")).toBe("present");
    expect(statusOf({ ...map, rock: "none" }, "rock")).toBeNull();
  });

  test("親指を下・不明・手なしは、状態を割り当てられない", () => {
    expect(isStatusGesture("thumbsDown")).toBe(false);
    expect(isStatusGesture("unknown")).toBe(false);
    expect(isStatusGesture(null)).toBe(false);
    expect(statusOf(map, "thumbsDown")).toBeNull();
    expect(statusOf(map, null)).toBeNull();
  });
});
