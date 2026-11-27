import type { AttendanceStatus } from "@acs/contracts";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ParticleField } from "../features/atmosphere/ParticleField";
import { PhotoBackdrop } from "../features/backdrop/PhotoBackdrop";
import { ConfirmScene } from "../features/confirm/ConfirmScene";
import { MemberBoard } from "../features/members/MemberBoard";
import { sampleMembers } from "../features/members/sampleMembers";
import type { Member } from "../features/members/types";
import { StatusStrip } from "../features/monitor/StatusStrip";
import { ScannerPanel } from "../features/scanner/ScannerPanel";
import { useCamera } from "../features/scanner/useCamera";
import { useSettings, useSettingsContext } from "../features/settings/SettingsProvider";
import { useNow } from "../shared/hooks/useNow";
import { useMotion, usePalette } from "../shared/theme/Theme";

/** 時計。数字が変わった桁だけ、下から繰り上がる */
function Clock() {
  const now = useNow();
  const time = now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  const progress = now.getSeconds() / 60;

  return (
    <div className="w-fit">
      <time
        dateTime={now.toISOString()}
        className="flex font-figure text-[9.5rem] leading-[0.8] font-extralight tabular-nums"
      >
        {Array.from(time).map((char, index) => (
          <span
            // 桁の位置と数字の組をキーにして、変わった桁だけ作り直す
            // biome-ignore lint/suspicious/noArrayIndexKey: 桁の位置そのものが意味を持つ
            key={`${index}-${char}`}
            className={`inline-block motion-safe:animate-roll ${char === ":" ? "px-1 text-haze" : ""}`}
          >
            {char}
          </span>
        ))}
      </time>
      {/* 1 分の経過を細い線で示す */}
      <div className="mt-4 h-px bg-rule">
        <div
          className="h-px origin-left bg-paper transition-transform duration-1000 ease-linear"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </div>
  );
}

function Today() {
  const now = useNow(30_000);
  const date = now.toLocaleDateString("ja-JP", { month: "long", day: "numeric" });
  const weekday = now.toLocaleDateString("ja-JP", { weekday: "long" });
  return (
    <p className="pb-6 text-right leading-snug">
      <span className="block text-2xl font-light">{date}</span>
      <span className="block text-lg text-haze">{weekday}</span>
    </p>
  );
}

export function KioskPage() {
  const settings = useSettings();
  const { connection } = useSettingsContext();
  const palette = usePalette();
  const motion = useMotion();
  const { video, state: camera } = useCamera();

  // デザイン確認用: ?preview=confirm で本人確認の画面を、?photo=番号 で指定の写真を出す(顔認識ができたら外す)
  const [params] = useSearchParams();
  const [members, setMembers] = useState<Member[]>(sampleMembers);
  const [confirming, setConfirming] = useState<Member | null>(
    params.get("preview") === "confirm" ? (sampleMembers.at(-1) ?? null) : null,
  );

  if (!settings) {
    return <div className="grid h-full place-items-center text-haze">準備しています</div>;
  }

  const { appearance, kioskText } = settings;

  const applyStatus = (member: Member, status: AttendanceStatus) => {
    setMembers((all) =>
      all.map((m) => (m.id === member.id ? { ...m, status, since: new Date() } : m)),
    );
    setConfirming(null);
  };

  return (
    <div className="relative h-full">
      <PhotoBackdrop
        source={appearance.photos}
        opacity={appearance.photoOpacity}
        intervalSeconds={appearance.photoIntervalSeconds}
        initialIndex={Number(params.get("photo") ?? 0) || 0}
      />
      {appearance.particlesEnabled && (
        <ParticleField
          count={appearance.particleCount}
          speed={appearance.particleSpeed}
          color={palette.paper}
          motion={motion}
        />
      )}

      <div className="relative z-10 grid h-full grid-rows-[auto_1fr_auto] px-14 pt-7 pb-6">
        <header className="flex items-center gap-8 motion-safe:animate-fade">
          {kioskText.title && (
            <p className="text-lg font-medium tracking-wide">{kioskText.title}</p>
          )}
          <Link to="/settings" className="btn ml-auto px-5 py-2">
            設定
          </Link>
        </header>

        <main className="grid min-h-0 grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-20 pt-8 pb-6">
          <ScannerPanel
            settings={settings}
            video={video}
            camera={camera}
            palette={palette}
            motion={motion}
          />
          <div className="flex min-h-0 flex-col gap-10">
            <div className="flex items-end justify-between motion-safe:animate-fade">
              <Clock />
              <Today />
            </div>
            {/*
              スクロールバーは右の余白(px-14)に出して、一覧の右端を時計の行と揃えたままにする。
              下端は溶かして消し、最後の行がその陰に残らないよう同じだけ下に余白を足す
            */}
            <div className="scroll-fade -mr-8 min-h-0 overflow-y-auto pr-[calc(2rem-9px)] pb-12 [scrollbar-gutter:stable]">
              <MemberBoard members={members} settings={settings} />
            </div>
          </div>
        </main>

        <StatusStrip
          settings={settings}
          connection={connection}
          aside="表示中のメンバーは、デザイン確認用のサンプルです"
        />
      </div>

      {confirming && (
        <ConfirmScene
          member={confirming}
          settings={settings}
          video={video}
          palette={palette}
          motion={motion}
          onSelect={(status) => applyStatus(confirming, status)}
          onReject={() => setConfirming(null)}
        />
      )}
    </div>
  );
}
