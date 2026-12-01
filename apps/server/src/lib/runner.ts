/**
 * 1 本ずつしか走らない定期の処理。上流 API の取り込みと送信キューに使う。
 *
 * - trigger() は今すぐ走らせる。走っている途中に呼ばれたら、終わったあとにもう 1 回だけ走らせる
 *   (同時に 2 本走らせない。何回呼ばれても、待っている「もう 1 回」は 1 つにまとめる)
 * - 終わったら、task が返したミリ秒(返さなければ interval())あとに次を予約する。タイマーはいつも 1 つ
 * - stop() のあとは予約しない。走っている途中の回は最後まで走る
 */
export function createRunner(options: {
  name: string;
  task: () => Promise<number | undefined>;
  interval: () => number;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let inFlight: Promise<void> | null = null;
  let again = false;
  let nextDelay: number | undefined;

  const schedule = () => {
    clearTimeout(timer);
    if (!running) return;
    timer = setTimeout(() => void trigger(), Math.max(0, nextDelay ?? options.interval()));
  };

  async function trigger(): Promise<void> {
    if (!running) return;
    if (inFlight) {
      again = true;
      return inFlight;
    }
    clearTimeout(timer);
    inFlight = (async () => {
      do {
        again = false;
        try {
          nextDelay = await options.task();
        } catch (error) {
          nextDelay = undefined;
          console.error(`[${options.name}] 処理に失敗しました`, error);
        }
      } while (again && running);
    })();
    try {
      await inFlight;
    } finally {
      inFlight = null;
      schedule();
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      void trigger();
    },
    trigger,
    stop() {
      running = false;
      again = false;
      clearTimeout(timer);
    },
    /** 走っている回が終わるのを待つ(テストと終了処理用) */
    idle: () => inFlight ?? Promise.resolve(),
  };
}

export type Runner = ReturnType<typeof createRunner>;
