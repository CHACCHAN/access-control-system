import type { AboutResponse, Settings, TtsSpeaker } from "@acs/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../../api";
import { OrbitMark } from "../../shared/Identity";

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 設定の項目と同じ並び(左に名前、右に値)で 1 行出す */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-dotted border-field/30 py-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-10">
      <dt className="text-lg font-medium">{label}</dt>
      <dd className="min-w-0 text-lg">{children}</dd>
    </div>
  );
}

/**
 * 設定の「更新」のページの下に出す、このソフトウェアについての情報。
 * バージョン・作成者・ライセンス・リポジトリはサーバー(ルートの package.json と env)から受け取り、
 * 使っているモデルや声の表記もここにまとめる(旧実装の設定画面の「システム」と同じ役目)。
 */
export function AboutPanel({ settings }: { settings: Settings }) {
  const [about, setAbout] = useState<AboutResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [speaker, setSpeaker] = useState<TtsSpeaker | null>(null);
  const speakerId = settings.tts.speaker;

  useEffect(() => {
    let alive = true;
    api.about
      .$get()
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        if (alive) setAbout(body);
      })
      .catch((error) => {
        console.warn("[about] 情報を取得できません", error);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // VOICEVOX の声は、利用規約に従って「VOICEVOX:話者名」と表記する
  useEffect(() => {
    let alive = true;
    api.tts.speakers
      .$get()
      .then(async (res) => {
        if (!res.ok) return;
        const speakers = await res.json();
        if (alive) setSpeaker(speakers.find((s) => s.id === speakerId) ?? null);
      })
      .catch(() => {
        // VOICEVOX が止まっているときは、話者名なしで出す
      });
    return () => {
      alive = false;
    };
  }, [speakerId]);

  return (
    <section className="mt-16" aria-labelledby="about-heading">
      <h3 id="about-heading" className="display text-4xl font-light">
        このソフトウェアについて
      </h3>

      {about ? (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <OrbitMark className="w-16 text-field" />
            <p className="font-figure text-7xl leading-none font-extralight tabular-nums">
              {about.version}
            </p>
            <p className="pb-1 text-lg text-field/70">
              {about.name}
              {about.description && <span className="block">{about.description}</span>}
            </p>
          </div>

          <dl className="mt-8">
            <Row label="作成者">{about.author || "—"}</Row>
            <Row label="ライセンス">
              {about.license}
              <p className="mt-1 text-base text-field/70">
                このソフトウェアは {about.license} License
                で提供します。「現状のまま」提供し、明示・黙示を問わず、どのような保証もしません。
              </p>
            </Row>
            {about.repository && (
              <Row label="ソースコード">
                <span className="break-all">{about.repository}</span>
              </Row>
            )}
            <Row label="サーバー">
              {about.runtime}。{formatDateTime(about.startedAt)} に起動
            </Row>
          </dl>
        </>
      ) : (
        <p className="mt-6 text-lg text-field/70">
          {failed ? "サーバーから情報を取得できませんでした" : "読み込み中…"}
        </p>
      )}

      <h4 className="mt-12 text-2xl font-medium">使っているもの</h4>
      <dl className="mt-4">
        <Row label="顔のモデル">
          InsightFace の buffalo_l(SCRFD・2d106det・ArcFace)
          <p className="mt-1 text-base text-field/70">
            非商用の研究用途に限って使えるモデル。初回の起動時に取得し、このソフトウェアには含めていない
          </p>
        </Row>
        <Row label="手のモデル">
          MediaPipe の手のひら検出と手の 21 点(OpenCV Zoo の ONNX 版、Apache License 2.0)
        </Row>
        <Row label="推論">onnxruntime-web(MIT License)</Row>
        <Row label="読み上げの声">
          {speaker ? `VOICEVOX:${speaker.name}` : "VOICEVOX"}
          <p className="mt-1 text-base text-field/70">
            VOICEVOX の利用規約に従い、使っている声の名前を表記する
          </p>
        </Row>
        <Row label="セリフを作るモデル">
          {settings.lines.enabled ? settings.lines.model : "使っていない"}
          <p className="mt-1 text-base text-field/70">
            llama.cpp(MIT License)で動かす。モデルのライセンスは Hugging Face
            のモデルのページで確かめる
          </p>
        </Row>
        <Row label="背景の写真">
          パブリックドメインの写真(出典は apps/kiosk/public/photos/CREDITS.md)
        </Row>
      </dl>
    </section>
  );
}
