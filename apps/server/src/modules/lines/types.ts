/** 頼まれたことができない(試しに作るときに LLM の用意ができていない、など) */
export class LinesError extends Error {
  override name = "LinesError";
  constructor(
    message: string,
    readonly status: 404 | 409 | 503,
  ) {
    super(message);
  }
}

/** LLM が返したものが、セリフとして使えなかった */
export class LineProblemError extends Error {
  override name = "LineProblemError";
}
