import { describe, expect, test } from "bun:test";
import { direct, holdsStill, IDLE_DIRECTOR, stepDirector } from "./director";
import { gestureSpec } from "./gestures";

const DT = 1 / 30;

/** ready のまま seconds 秒進める */
function run(director: typeof IDLE_DIRECTOR, seconds: number, ready = true) {
  let d = director;
  for (let t = 0; t < seconds; t += DT) d = stepDirector(d, DT, ready);
  return d;
}

describe("反応の段取り", () => {
  test("本人確認の画面が出たら、こちらを向けてから手を振り、閉じるまで立ち止まる", () => {
    let d = direct(IDLE_DIRECTOR, { type: "attention", on: true, gesture: "wave" });
    expect(d.queued).toBe("wave");
    // まだこちらを向けていなければ、始めない
    d = run(d, 1, false);
    expect(d.playing).toBeNull();
    expect(holdsStill(d)).toBe(true);
    d = stepDirector(d, DT, true);
    expect(d.playing?.name).toBe("wave");
    // 振り終えても、画面を閉じるまでは立ち止まったまま
    d = run(d, 10);
    expect(d.playing).toBeNull();
    expect(holdsStill(d)).toBe(true);
    d = direct(d, { type: "attention", on: false, gesture: "wave" });
    expect(holdsStill(d)).toBe(false);
  });

  test("状態を変えたら、演じている途中のしぐさを打ち切って、その状態のしぐさをする", () => {
    let d = direct(IDLE_DIRECTOR, { type: "attention", on: true, gesture: "wave" });
    d = run(d, 0.5);
    expect(d.playing?.name).toBe("wave");
    d = direct(d, { type: "attention", on: false, gesture: "wave" });
    d = direct(d, { type: "gesture", name: "bow" });
    expect(d.playing).toBeNull();
    expect(d.queued).toBe("bow");
    d = stepDirector(d, DT, true);
    expect(d.playing?.name).toBe("bow");
    // 終わったら歩き出せる
    d = run(d, (gestureSpec("bow")?.duration ?? 0) + 0.1);
    expect(holdsStill(d)).toBe(false);
  });

  test("「なにもしない」は、立ち止まらせない", () => {
    let d = direct(IDLE_DIRECTOR, { type: "attention", on: true, gesture: "none" });
    expect(d.queued).toBeNull();
    d = direct(d, { type: "attention", on: false, gesture: "none" });
    d = direct(d, { type: "gesture", name: "none" });
    expect(holdsStill(d)).toBe(false);
  });

  test("掴まれたら、しぐさを取りやめる", () => {
    let d = direct(IDLE_DIRECTOR, { type: "gesture", name: "cheer" });
    d = stepDirector(d, DT, true);
    expect(d.playing?.name).toBe("cheer");
    d = direct(d, { type: "grabbed" });
    expect(holdsStill(d)).toBe(false);
  });

  test("掴まれている間に本人確認の画面が出たら、降りてこちらを向けてから手を振る", () => {
    let d = direct(IDLE_DIRECTOR, { type: "attention", on: true, gesture: "wave" });
    d = run(d, 2, false);
    expect(d.queued).toBe("wave");
    d = stepDirector(d, DT, true);
    expect(d.playing?.name).toBe("wave");
  });

  test("しぐさの長さを渡せば(VRMA のファイル)、その長さだけ演じる", () => {
    const durationOf = (name: string) => (name === "nod" ? 4 : null);
    let d = direct(IDLE_DIRECTOR, { type: "gesture", name: "nod" });
    d = stepDirector(d, DT, true, durationOf);
    expect(d.playing?.name).toBe("nod");
    // コードで作ったうなずきの長さを過ぎても、まだ続く
    for (let t = 0; t < 3; t += DT) d = stepDirector(d, DT, true, durationOf);
    expect(d.playing?.name).toBe("nod");
    for (let t = 0; t < 1.2; t += DT) d = stepDirector(d, DT, true, durationOf);
    expect(d.playing).toBeNull();
  });
});
