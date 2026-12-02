import type { TopicsStatus } from "@acs/contracts";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { formatDateTime, Note, Row } from "../host/parts";

/** 一覧に出す見出しの数 */
const SHOWN_HEADLINES = 8;

function WeatherRow({ weather }: { weather: TopicsStatus["weather"] }) {
  switch (weather.state) {
    case "never":
      return <>まだ取っていません</>;
    case "ok":
      return (
        <>
          {weather.summary ?? "渡す項目がありません(項目をすべてオフにしています)"}
          <Note>{formatDateTime(weather.fetchedAt)} に取りました</Note>
        </>
      );
    case "error":
      return (
        <>
          <span className="text-warn-ink">取れませんでした</span>
          <Note warn>{weather.error}</Note>
          <Note>{formatDateTime(weather.checkedAt)} に試しました</Note>
        </>
      );
  }
}

function NewsRow({ news }: { news: TopicsStatus["news"] }) {
  switch (news.state) {
    case "never":
      return <>まだ取っていません</>;
    case "error":
      return (
        <>
          <span className="text-warn-ink">取れませんでした</span>
          <Note warn>{news.error}</Note>
          <Note>{formatDateTime(news.checkedAt)} に試しました</Note>
        </>
      );
    case "ok":
      return (
        <>
          使える見出し {news.headlines.length} 件(使わない言葉や古さで外したもの {news.excluded} 件)
          {news.headlines.length > 0 && (
            <ul className="mt-2 list-disc pl-6 text-base">
              {news.headlines.slice(0, SHOWN_HEADLINES).map((item) => (
                <li key={`${item.source}-${item.title}`}>{item.title}</li>
              ))}
            </ul>
          )}
          {news.headlines.length > SHOWN_HEADLINES && (
            <Note>ほか {news.headlines.length - SHOWN_HEADLINES} 件</Note>
          )}
          {news.failed.map((feed) => (
            <Note key={feed.url} warn>
              {feed.url}: {feed.error}
            </Note>
          ))}
          <Note>{formatDateTime(news.fetchedAt)} に取りました</Note>
        </>
      );
  }
}

/**
 * 設定の「話題」の上に出す欄。いま LLM に渡せる天気の文とニュースの見出し、取り直すボタン。
 * セリフを作る設定がオフの間は、サーバーは天気とニュースを取りに行かない(取り直すボタンでは取る)
 */
export function TopicsPanel() {
  const [status, setStatus] = useState<TopicsStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.lines.topics.$get();
      if (res.ok) setStatus(await res.json());
    } catch {
      // つながっていなければ出さない
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setBusy(true);
    try {
      const res = await api.lines.topics.refresh.$post();
      if (res.ok) setStatus(await res.json());
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <p className="mt-10 text-lg text-field/70">読み込み中…</p>;
  return (
    <section className="mt-16" aria-labelledby="topics-heading">
      <h3 id="topics-heading" className="display text-4xl font-light">
        いま渡せる話題
      </h3>
      <dl className="mt-6">
        <Row label="天気">
          <WeatherRow weather={status.weather} />
        </Row>
        <Row label="ニュース">
          <NewsRow news={status.news} />
        </Row>
      </dl>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
          className="btn px-8 py-3"
        >
          {busy ? "取っています…" : "今すぐ取り直す"}
        </button>
        <p className="text-base text-field/70">保存してある設定で取り直します</p>
      </div>
    </section>
  );
}
