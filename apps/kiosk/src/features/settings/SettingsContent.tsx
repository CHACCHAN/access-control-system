import type { SettingKey, Settings } from "@acs/contracts";
import { CharacterPreview } from "../character/CharacterPreview";
import { LogsPanel } from "../host/LogsPanel";
import { PowerPanel } from "../host/PowerPanel";
import { UpdatePanel } from "../host/UpdatePanel";
import { LinesPanel } from "../lines/LinesPanel";
import { TopicsPanel } from "../lines/TopicsPanel";
import { UpstreamPanel } from "../upstream/UpstreamPanel";
import { AboutPanel } from "./AboutPanel";
import { FieldInput } from "./fields/FieldInput";
import type { LayoutCategory, LayoutGroup, LayoutPage } from "./layout";
import { formFields, isWide } from "./schemaForm";
import type { SearchHit } from "./search";

/** 項目の行を出すのに要る、設定画面の状態と操作 */
export interface RowState {
  /** 画面に出す値(下書きを含む) */
  value: (key: SettingKey) => unknown;
  /** 保存していない変更がある */
  dirty: (key: SettingKey) => boolean;
  /** 初期値から変えてある(「初期値に戻す」を出す) */
  overridden: (key: SettingKey) => boolean;
  error: (key: SettingKey) => string | undefined;
  change: (key: SettingKey, value: unknown) => void;
  reset: (key: SettingKey) => void;
}

const titleOf = (key: SettingKey) => formFields.get(key)?.node.title ?? key;

/** まとまりのスイッチがオフで、この項目が使われないか */
const switchedOff = (group: LayoutGroup, key: SettingKey, rows: RowState) =>
  group.enabledBy !== undefined && key !== group.enabledBy && rows.value(group.enabledBy) === false;

/** スイッチがオフのとき、そのことを知らせる文 */
function OffNote({ by, short }: { by: SettingKey; short?: boolean }) {
  return (
    <p className={short ? "text-base text-field/85" : "pt-1 pb-3 text-base text-field/85"}>
      {short
        ? `「${titleOf(by)}」がオフなので使われません`
        : `「${titleOf(by)}」がオフのあいだ、このまとまりの設定は使われません`}
    </p>
  );
}

/** 小見出しと項目の行。スイッチがオフなら、スイッチ以外を薄くする */
function GroupBlock(props: {
  group: LayoutGroup;
  keys: SettingKey[];
  rows: RowState;
  /** 小見出しを出す(ページの最初の見出しなしのまとまりは出さない) */
  showTitle: boolean;
}) {
  const { group, keys, rows, showTitle } = props;
  if (keys.length === 0) return null;
  const off = group.enabledBy !== undefined && rows.value(group.enabledBy) === false;
  const switchHere = group.enabledBy !== undefined && keys.includes(group.enabledBy);
  return (
    <section className="mt-8">
      {showTitle && group.title && (
        <div className="mb-2 flex flex-wrap items-baseline gap-x-4">
          <h3 className="display text-2xl font-medium">{group.title}</h3>
          {off && !switchHere && group.enabledBy && <OffNote by={group.enabledBy} short />}
        </div>
      )}
      {keys.map((key) => (
        <div key={key}>
          <FieldRow settingKey={key} rows={rows} dimmed={switchedOff(group, key, rows)} />
          {off && key === group.enabledBy && <OffNote by={key} />}
        </div>
      ))}
    </section>
  );
}

/**
 * ページの下の「詳しい設定」。めったに変えない項目を、元のまとまりの小見出しごとにたたんで出す。
 * 開くかどうかは呼ぶ側が持つ(保存していない変更やエラーがあれば開いたままにする)
 */
function AdvancedBlock(props: {
  page: LayoutPage;
  rows: RowState;
  open: boolean;
  /** 開いたままにしなければならない(変更やエラーがある) */
  forced: boolean;
  onToggle: () => void;
}) {
  const { page, rows, open, forced, onToggle } = props;
  const groups = page.groups.filter((group) => group.advanced?.length);
  const keys = groups.flatMap((group) => group.advanced ?? []);
  if (keys.length === 0) return null;
  const changed = keys.filter(rows.overridden).length;
  const shown = open || forced;
  const panelId = `advanced-${page.id}`;
  return (
    <section className="mt-16 border-t border-field/30 pt-2">
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={panelId}
        disabled={forced}
        onClick={onToggle}
        className="flex w-full flex-wrap items-baseline gap-x-4 py-4 text-left disabled:cursor-default"
      >
        <span className="display text-2xl font-medium">詳しい設定</span>
        <span className="text-field/85">
          {keys.length} 件{changed > 0 && `、うち ${changed} 件を初期値から変えています`}
        </span>
        {!forced && (
          <span className="ml-auto text-lg underline underline-offset-4">
            {shown ? "たたむ" : "開く"}
          </span>
        )}
      </button>
      {shown && (
        <div id={panelId}>
          <p className="text-field/85">
            ふだんは変えなくてよい、細かい調整です。困ったときだけ変えてください
          </p>
          {groups.map((group, i) => (
            <GroupBlock
              key={group.title ?? i}
              group={group}
              keys={group.advanced ?? []}
              rows={rows}
              showTitle={groups.length > 1}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** 1 つのページ: 見出し・説明・(あれば)いまの様子・まとまり・詳しい設定 */
export function PageView(props: {
  category: LayoutCategory;
  page: LayoutPage;
  rows: RowState;
  settings: Settings;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
}) {
  const { category, page, rows, settings, advancedOpen, onToggleAdvanced } = props;
  const advancedKeys = page.groups.flatMap((group) => group.advanced ?? []);
  const forced = advancedKeys.some((key) => rows.dirty(key) || rows.error(key));
  return (
    <div className="max-w-5xl motion-safe:animate-fade">
      <p className="text-lg text-field/85">{category.title}</p>
      <h2 className="display text-3xl font-medium md:text-5xl">{page.title}</h2>
      {page.description && <p className="mt-3 text-lg text-field/85">{page.description}</p>}
      {page.panels?.top === "upstream" && <UpstreamPanel />}
      {page.panels?.top === "update" && <UpdatePanel />}
      {page.panels?.top === "power" && <PowerPanel />}
      {page.panels?.top === "lines" && <LinesPanel settings={settings} />}
      {page.panels?.top === "topics" && <TopicsPanel />}
      {page.panels?.top === "character" && <CharacterPreview />}
      {page.groups.map((group, i) => (
        <GroupBlock key={group.title ?? i} group={group} keys={group.keys} rows={rows} showTitle />
      ))}
      <AdvancedBlock
        page={page}
        rows={rows}
        open={advancedOpen}
        forced={forced}
        onToggle={onToggleAdvanced}
      />
      {page.panels?.bottom === "logs" && <LogsPanel lines={settings.system.logLines} />}
      {page.panels?.bottom === "about" && <AboutPanel settings={settings} />}
    </div>
  );
}

/** さがした結果。見つかった項目を、置いてあるページごとにそのまま編集できる形で出す */
export function SearchView(props: {
  query: string;
  hits: SearchHit[];
  rows: RowState;
  onOpenPage: (page: LayoutPage) => void;
}) {
  const { query, hits, rows, onOpenPage } = props;
  const count = hits.reduce((sum, hit) => sum + hit.keys.length, 0);
  return (
    <div className="max-w-5xl motion-safe:animate-fade">
      <h2 className="display text-3xl font-medium md:text-5xl">「{query.trim()}」をさがした結果</h2>
      <p className="mt-3 text-lg text-field/85">
        {count > 0
          ? `${hits.length} ページで ${count} 件見つかりました。ここでそのまま変えられます`
          : "見つかりませんでした。別の言葉か、短い言葉でさがしてください"}
      </p>
      {hits.map(({ category, page, keys }) => (
        <section key={page.id} className="mt-8">
          <button
            type="button"
            onClick={() => onOpenPage(page)}
            className="mb-2 text-left text-xl underline-offset-4 hover:underline"
          >
            <span className="text-field/85">{category.title} › </span>
            <span className="font-medium">{page.title}</span>
          </button>
          {keys.map((key) => {
            const group = page.groups.find(
              (g) => g.keys.includes(key) || g.advanced?.includes(key),
            );
            return (
              <FieldRow
                key={key}
                settingKey={key}
                rows={rows}
                dimmed={group ? switchedOff(group, key, rows) : false}
              />
            );
          })}
        </section>
      ))}
    </div>
  );
}

function FieldRow(props: { settingKey: SettingKey; rows: RowState; dimmed: boolean }) {
  const { settingKey: key, rows, dimmed } = props;
  const field = formFields.get(key);
  if (!field) return null;
  const error = rows.error(key);
  // 一覧と表は、説明の下に横幅いっぱいで出す(右の列に押し込むと縦に長くなる)
  const wide = isWide(field.node);
  return (
    <section
      className={`relative grid gap-4 border-t border-dotted border-field/30 py-6 transition-opacity ${
        wide ? "" : "lg:grid-cols-[minmax(14rem,38%)_minmax(0,1fr)] lg:gap-8"
      } ${dimmed ? "opacity-45" : ""}`}
    >
      {/* 未保存の変更がある項目は、左端に線を引く */}
      {rows.dirty(key) && (
        <span aria-hidden="true" className="absolute top-6 bottom-6 -left-5 w-[3px] bg-field" />
      )}
      <div className={wide ? "max-w-3xl" : undefined}>
        <label htmlFor={key} className="text-lg font-medium">
          {field.node.title}
        </label>
        {field.node.description && <p className="mt-1 text-field/85">{field.node.description}</p>}
        {rows.overridden(key) && (
          <button
            type="button"
            onClick={() => rows.reset(key)}
            className="mt-2 block text-sm text-field/85 underline underline-offset-4 hover:text-field"
          >
            初期値に戻す
          </button>
        )}
      </div>
      <div className={wide ? "min-w-0" : "min-w-0 self-center"}>
        <FieldInput
          id={key}
          node={field.node}
          value={rows.value(key)}
          onChange={(value) => rows.change(key, value)}
          expand={error !== undefined}
        />
        {error && <p className="mt-2 font-medium text-warn-ink">{error}</p>}
      </div>
    </section>
  );
}
