/** 本体の操作を受け付けられないとき。status は HTTP の応答に使う */
export class HostActionError extends Error {
  constructor(
    message: string,
    /** 400: 頼み方が違う、404: まだない、409: 今はできない、500: 失敗、503: この環境ではできない、504: 返事がない */
    readonly status: 400 | 404 | 409 | 500 | 503 | 504,
  ) {
    super(message);
  }
}
