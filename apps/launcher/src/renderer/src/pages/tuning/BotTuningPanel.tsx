import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GROUND_AI_DRIVE_MODES,
  GROUND_AI_MODES,
  TuningPatchSchema,
  type GroundAiTuningValues,
  type TuningPatch,
  type TuningView,
} from '@shared/schemas/tuning.ts';
import { Row } from '../../components/Row.tsx';
import {
  ALL_BOT_FIELDS,
  BOT_TUNING_GROUPS,
  readBotFieldValue,
  type BotFieldSpec,
} from './bot-tuning-fields.ts';

type DraftMap = Record<string, string | boolean>;

interface Props {
  readonly data: TuningView;
  readonly saving: boolean;
  readonly onSave: (patch: TuningPatch) => Promise<void>;
}

function toInputValue(value: string | number | boolean): string | boolean {
  return typeof value === 'boolean' ? value : String(value);
}

function mergeSection<T extends Record<string, unknown>>(
  base: T,
  patch: { readonly [K in keyof T]?: T[K] | undefined } | undefined,
): T {
  if (!patch) return base;
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) next[key] = value;
  }
  return next as T;
}

function hasValidCrossFieldRules(effective: GroundAiTuningValues, patch: TuningPatch['groundAi']): boolean {
  if (!patch) return true;
  const cmd = mergeSection(effective.commander, patch.commander);
  if (cmd.bttlAssaultPct + cmd.bttlFlankPct + cmd.bttlOverwatchPct > 100) return false;
  if (cmd.conqAssaultPct + cmd.conqFlankPct > 100) return false;
  if (cmd.conqHoldDefendPct + cmd.conqHoldOverwatchPct > 100) return false;
  const macro = mergeSection(effective.macro, patch.macro);
  if (macro.recaptureMaxBots < macro.recaptureMinBots) return false;
  const sm = mergeSection(effective.stateMachine, patch.stateMachine);
  if (sm.coverMaxDistM <= sm.coverMinDistM) return false;
  const est = mergeSection(effective.estimation, patch.estimation);
  if (est.watchMaxSec < est.watchMinSec || est.velStableSpanSec <= est.velSampleMinSpanSec) return false;
  const fc = mergeSection(effective.fireControl, patch.fireControl);
  if (fc.midRangeM <= fc.closeRangeM || fc.longRangeM <= fc.midRangeM) return false;
  return fc.pointBlankMaxSpeedKmh >= fc.closeRangeMaxSpeedKmh;
}

export function BotTuningPanel({ data, saving, onSave }: Props) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState<DraftMap>({});
  const [message, setMessage] = useState<'invalid' | 'saved' | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(BOT_TUNING_GROUPS.map((group) => [group.id, group.defaultOpen])),
  );

  const format = new Intl.NumberFormat(i18n.language);
  const activeMode = String(draft['groundAi.mode'] ?? data.effective.groundAi.mode);
  const allOpen = BOT_TUNING_GROUPS.every((group) => openGroups[group.id]);

  const set = (id: string, value: string | boolean): void => {
    setMessage(null);
    setDraft((previous) => ({ ...previous, [id]: value }));
  };

  const toggleAllGroups = (): void => {
    const nextState = !allOpen;
    setOpenGroups(Object.fromEntries(BOT_TUNING_GROUPS.map((group) => [group.id, nextState])));
  };

  const reset = (): void => {
    setMessage(null);
    setDraft(Object.fromEntries(
      ALL_BOT_FIELDS.map((spec) => [spec.id, toInputValue(readBotFieldValue(data.defaults, spec))]),
    ));
  };

  const fieldLabel = (spec: BotFieldSpec): string => {
    if (spec.kind === 'flatInt') return t(`tuning.fields.${spec.id}`);
    if (spec.kind === 'groundAiMode') return t('tuning.botFields.mode');
    return t(`tuning.botFields.${spec.section}.${spec.field}`);
  };

  const defaultLabel = (spec: BotFieldSpec): string => {
    const value = readBotFieldValue(data.defaults, spec);
    if (spec.kind === 'groundAiMode') return t(`tuning.botModes.${value}`);
    if (spec.kind === 'driveMode') return t(`tuning.botDriveModes.${value}`);
    if (spec.kind === 'steerSign') return value === 1 ? t('tuning.botSteer.normal') : t('tuning.botSteer.inverted');
    if (typeof value === 'boolean') return t(value ? 'tuning.on' : 'tuning.off');
    const formatted = format.format(Number(value));
    const unit = 'unit' in spec && spec.unit ? ` ${spec.unit}` : '';
    return `${formatted}${unit}`;
  };

  const renderEditor = (spec: BotFieldSpec): ReactNode => {
    const active = draft[spec.id] ?? toInputValue(readBotFieldValue(data.effective, spec));
    const label = fieldLabel(spec);

    if (spec.kind === 'bool') {
      return (
        <input
          type="checkbox"
          aria-label={label}
          disabled={saving}
          checked={active === true}
          onChange={(event) => set(spec.id, event.target.checked)}
        />
      );
    }
    if (spec.kind === 'groundAiMode') {
      return (
        <select
          className="select"
          aria-label={label}
          disabled={saving}
          value={String(active)}
          onChange={(event) => set(spec.id, event.target.value)}
        >
          {GROUND_AI_MODES.map((mode) => (
            <option key={mode} value={mode}>{t(`tuning.botModes.${mode}`)}</option>
          ))}
        </select>
      );
    }
    if (spec.kind === 'driveMode') {
      return (
        <select
          className="select"
          aria-label={label}
          disabled={saving}
          value={String(active)}
          onChange={(event) => set(spec.id, event.target.value)}
        >
          {GROUND_AI_DRIVE_MODES.map((mode) => (
            <option key={mode} value={mode}>{t(`tuning.botDriveModes.${mode}`)}</option>
          ))}
        </select>
      );
    }
    if (spec.kind === 'steerSign') {
      return (
        <select
          className="select"
          aria-label={label}
          disabled={saving}
          value={String(active)}
          onChange={(event) => set(spec.id, event.target.value)}
        >
          <option value="1">{t('tuning.botSteer.normal')}</option>
          <option value="-1">{t('tuning.botSteer.inverted')}</option>
        </select>
      );
    }
    const isInt = spec.kind === 'int' || spec.kind === 'flatInt';
    const unit = 'unit' in spec ? spec.unit : undefined;
    return (
      <div className="copy-list-actions">
        <input
          className="input"
          aria-label={label}
          type="number"
          min={spec.min}
          max={spec.max}
          step={isInt ? '1' : 'any'}
          value={String(active)}
          disabled={saving}
          onChange={(event) => set(spec.id, event.target.value)}
        />
        {unit && <span>{unit}</span>}
      </div>
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const rawPatch: Record<string, unknown> = {};
    const groundAiPatch: Record<string, unknown> = {};

    for (const spec of ALL_BOT_FIELDS) {
      if (!(spec.id in draft)) continue;
      const raw = draft[spec.id];
      if (spec.kind === 'flatInt') {
        rawPatch[spec.id] = raw === '' ? NaN : Number(raw);
      } else if (spec.kind === 'groundAiMode') {
        groundAiPatch['mode'] = raw;
      } else {
        const parsed = spec.kind === 'bool' || spec.kind === 'driveMode'
          ? raw
          : (raw === '' ? NaN : Number(raw));
        const sectionObj = (groundAiPatch[spec.section] as Record<string, unknown> | undefined) ?? {};
        sectionObj[spec.field] = parsed;
        groundAiPatch[spec.section] = sectionObj;
      }
    }
    if (Object.keys(groundAiPatch).length > 0) rawPatch['groundAi'] = groundAiPatch;

    const result = TuningPatchSchema.safeParse(rawPatch);
    if (!result.success || !hasValidCrossFieldRules(data.effective.groundAi, result.data.groundAi)) {
      setMessage('invalid');
      return;
    }
    setMessage(null);
    onSave(result.data).then(() => {
      setDraft({});
      setMessage('saved');
    }).catch(() => undefined);
  };

  return (
    <form onSubmit={submit}>
      <div className="tuning-toolbar">
        <p className="small">{t('tuning.botModeHint')}</p>
        <button type="button" className="button" onClick={toggleAllGroups}>
          {t(allOpen ? 'tuning.collapseAll' : 'tuning.expandAll')}
        </button>
      </div>
      {activeMode === 'stock' && (
        <p className="notice">{t('tuning.botStockNotice')}</p>
      )}
      {BOT_TUNING_GROUPS.map((group) => (
        <details
          key={group.id}
          className="tuning-group"
          open={openGroups[group.id]}
          onToggle={(event) => {
            const isOpen = event.currentTarget.open;
            setOpenGroups((prev) => (prev[group.id] === isOpen ? prev : { ...prev, [group.id]: isOpen }));
          }}
        >
          <summary className="tuning-group-summary">
            <span>{t(`tuning.botGroups.${group.id}`)}</span>
            <small>{t(`tuning.botGroupHints.${group.id}`)}</small>
          </summary>
          <div className="tuning-group-body">
            {group.fields.map((spec) => (
              <Row
                key={spec.id}
                label={fieldLabel(spec)}
                hint={t('tuning.default', { value: defaultLabel(spec) })}
              >
                {renderEditor(spec)}
              </Row>
            ))}
          </div>
        </details>
      ))}
      <div className="copy-list-actions tuning-actions">
        <button type="button" className="button" disabled={saving} onClick={reset}>{t('tuning.reset')}</button>
        <button type="submit" className="button button-primary" disabled={saving || Object.keys(draft).length === 0}>
          {t('saves.apply')}
        </button>
      </div>
      {message && <p className="small" role={message === 'invalid' ? 'alert' : 'status'}>{t(`tuning.${message}`)}</p>}
    </form>
  );
}
