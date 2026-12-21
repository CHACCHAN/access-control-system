import { useSettingsContext } from "../features/settings/SettingsProvider";

/** 青焼きの軌道と星のシンボルマーク。currentColor で刷るため青地・白地のどちらでも馴染む */
export function OrbitMark({ className }: { className?: string }) {
  return (
    <span className={className ? `orbit-mark ${className}` : "orbit-mark"} aria-hidden="true" />
  );
}

/** 横組みのロゴ(シンボル + ACS + ACCESS CONTROL SYSTEM)。テーマ色と白地(.on-paper)に追従する */
export function BrandLogo({
  alt = "ACS — Access Control System",
  className = "brand-logo",
}: {
  alt?: string;
  className?: string;
}) {
  return (
    <img
      src="/brand/acs-logo.png"
      alt={alt}
      width={892}
      height={418}
      className={className}
      decoding="async"
    />
  );
}

export function Identity({ title }: { title: string }) {
  return (
    <div className="identity">
      <OrbitMark className="identity-mark" />
      <BrandLogo alt="" className="brand-logo identity-logo" />
      <span className="sr-only">ACS</span>
      {title && <p>{title}</p>}
    </div>
  );
}

const paths = {
  add: "M14 21v-2a6 6 0 0 0-12 0v2 M12 7a4 4 0 1 0-8 0 4 4 0 1 0 8 0 M18 8v8m-4-4h8",
  settings:
    "M9 4V2h6v2l3 2 2-1 3 5-2 1v3l2 1-3 5-2-1-3 1v2H9v-2l-3-1-2 1-3-5 2-1v-3l-2-1 3-5 2 1z M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  back: "M21 12H3m8-8-8 8 8 8",
  next: "m9 5 7 7-7 7",
  close: "m5 5 14 14M19 5 5 19",
  check: "m3 12 6 6L21 5",
  present: "M4 4h16v16H4z M8 12l3 3 5-6",
  away: "M10 3H4v18h6 M8 12h13m-6-6 6 6-6 6",
  left: "M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Startup() {
  const { loadError, connection } = useSettingsContext();
  const waiting = connection !== "open";
  return (
    <main className="grid h-full place-content-center justify-items-center gap-6 px-6 text-center">
      <BrandLogo className="brand-logo startup-logo" />
      <p role="status">
        {waiting
          ? "サーバーに接続しています"
          : loadError
            ? "設定を読み込めませんでした"
            : "準備しています"}
      </p>
      {(loadError || connection === "closed") && (
        <button type="button" className="btn" onClick={() => location.reload()}>
          再読み込み
        </button>
      )}
    </main>
  );
}
