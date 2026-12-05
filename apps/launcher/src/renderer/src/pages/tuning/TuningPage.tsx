import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { InstallRecord } from '@shared/schemas/install.ts';
import { AUTO_TARGET_PICKS, TuningPatchSchema, type TuningPatch, type TuningValues, type TuningView } from '@shared/schemas/tuning.ts';
import { Row } from '../../components/Row.tsx';
import { Sheet } from '../../components/Sheet.tsx';
import { ipcInvoke } from '../../ipc.ts';
import type { TuningSection } from '../../shell/navigation.ts';
import { BotTuningPanel } from './BotTuningPanel.tsx';

type SimpleSection = Exclude<TuningSection, 'bots'>;
type Field = Exclude<keyof TuningValues, 'groundAi'>;
type Draft = Partial<Record<Field, string | boolean>>;
const fields = {
  rewards: ['rewardMultiplierSilverLions', 'rewardMultiplierResearchPoints', 'friendlyKillPenaltyMul'],
  battle: ['maxPlayers', 'smallTeamsMaxPlayers', 'brSpreadMrank', 'subModeChance', 'strikeUcavSpawnScore', 'nuclearEscalationStrategicBombers'],
  newProfile: ['silverLions', 'goldenEagles'],
  research: ['preferLineSuccessor', 'autoTargetPick'],
} as const satisfies Record<SimpleSection, readonly Field[]>;

interface Props {
  readonly copy: InstallRecord;
  readonly section: TuningSection;
  readonly onError: (error: unknown) => void;
}

function inputValue(field: Field, value: TuningValues[Field]): string | boolean {
  if (field === 'subModeChance') return String(Number((Number(value) * 100).toPrecision(14)));
  return typeof value === 'boolean' ? value : String(value);
}

export function TuningPage({ copy, section, onError }: Props) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<TuningView | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<'invalid' | 'saved' | null>(null);
  const title = t(`tuning.sections.${section}`);

  useEffect(() => {
    let mounted = true;
    ipcInvoke('tuning:get', { copyId: copy.id }).then((result) => {
      if (mounted) setData(result);
    }).catch(onError);
    return () => { mounted = false; };
  }, [copy.id, onError]);

  if (!data) return <Sheet title={title} aside={copy.name}><p className="lead">{t('tuning.loading')}</p></Sheet>;
  const loaded = data;

  const savePatch = async (patch: TuningPatch): Promise<void> => {
    setSaving(true);
    try {
      const next = await ipcInvoke('tuning:update', { copyId: copy.id, patch });
      setData(next);
    } catch (error) {
      onError(error);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  if (section === 'bots') {
    return (
      <Sheet title={title} aside={copy.name} foot={t('tuning.nextLaunch')}>
        <p className="small">{t('tuning.shared')}</p>
        <BotTuningPanel data={loaded} saving={saving} onSave={savePatch} />
      </Sheet>
    );
  }

  const sectionFields: readonly Field[] = fields[section];
  const format = new Intl.NumberFormat(i18n.language);
  const set = (field: Field, value: string | boolean): void => {
    setMessage(null);
    setDraft((previous) => ({ ...previous, [field]: value }));
  };
  const reset = (): void => {
    setMessage(null);
    setDraft((previous) => {
      const next = { ...previous };
      for (const field of sectionFields) next[field] = inputValue(field, loaded.defaults[field]);
      return next;
    });
  };
  const defaultLabel = (field: Field): string => {
    const value = loaded.defaults[field];
    if (field === 'brSpreadMrank') return '±' + (Number(value) / 3).toFixed(1);
    if (field === 'subModeChance') return format.format(Number(value) * 100) + '%';
    if (field === 'autoTargetPick') return t(`tuning.target.${value}`);
    if (typeof value === 'boolean') return t(value ? 'tuning.on' : 'tuning.off');
    return format.format(Number(value));
  };
  const editor = (field: Field): ReactNode => {
    const active = draft[field] ?? inputValue(field, loaded.effective[field]);
    const label = t(`tuning.fields.${field}`);
    if (typeof loaded.defaults[field] === 'boolean') {
      return <input type="checkbox" aria-label={label} disabled={saving} checked={active === true} onChange={(event) => set(field, event.target.checked)} />;
    }
    if (field === 'autoTargetPick') {
      return (
        <select className="select" aria-label={label} disabled={saving} value={String(active)} onChange={(event) => set(field, event.target.value)}>
          {AUTO_TARGET_PICKS.map((pick) => <option key={pick} value={pick}>{t(`tuning.target.${pick}`)}</option>)}
        </select>
      );
    }
    if (field === 'brSpreadMrank') {
      return (
        <select className="select" aria-label={label} disabled={saving} value={String(active)} onChange={(event) => set(field, event.target.value)}>
          {Array.from({ length: 13 }, (_, mrank) => <option key={mrank} value={mrank}>±{(mrank / 3).toFixed(1)}</option>)}
        </select>
      );
    }
    const decimal = field === 'subModeChance' || section === 'rewards';
    return (
      <div className="copy-list-actions">
        <input className="input" aria-label={label} type="number" min="0" step={decimal ? 'any' : '1'}
          value={String(active)} disabled={saving} onChange={(event) => set(field, event.target.value)} />
        {field === 'subModeChance' && <span>%</span>}
      </div>
    );
  };
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const input = Object.fromEntries((Object.keys(draft) as Field[]).map((field) => {
      const value = draft[field];
      const parsed = typeof loaded.effective[field] === 'number'
        ? (value === '' ? NaN : Number(value) / (field === 'subModeChance' ? 100 : 1))
        : value;
      return [field, parsed];
    }));
    const result = TuningPatchSchema.safeParse(input);
    if (!result.success) {
      setMessage('invalid');
      return;
    }
    setMessage(null);
    savePatch(result.data).then(() => {
      setDraft({});
      setMessage('saved');
    }).catch(() => undefined);
  };

  return (
    <Sheet title={title} aside={copy.name} foot={t('tuning.nextLaunch')}>
      <p className="small">{t('tuning.shared')}</p>
      <form onSubmit={submit}>
        {sectionFields.map((field) => (
          <Row key={field} label={t(`tuning.fields.${field}`)} hint={t('tuning.default', { value: defaultLabel(field) })}>
            {editor(field)}
          </Row>
        ))}
        <div className="copy-list-actions">
          <button type="button" className="button" disabled={saving} onClick={reset}>{t('tuning.reset')}</button>
          <button type="submit" className="button button-primary" disabled={saving || Object.keys(draft).length === 0}>{t('saves.apply')}</button>
        </div>
      </form>
      {message && <p className="small" role={message === 'invalid' ? 'alert' : 'status'}>{t(`tuning.${message}`)}</p>}
    </Sheet>
  );
}
