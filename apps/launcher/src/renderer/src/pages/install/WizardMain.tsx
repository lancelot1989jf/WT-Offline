import { useTranslation } from 'react-i18next';
import { Row } from '../../components/Row.tsx';
import { Sheet } from '../../components/Sheet.tsx';
import { CheckStep } from './CheckStep.tsx';
import { DataStep } from './DataStep.tsx';
import { MethodStep } from './MethodStep.tsx';
import { ModeStep } from './ModeStep.tsx';
import { ProgressStep } from './ProgressStep.tsx';
import { SourceStep, sourceUsable } from './SourceStep.tsx';
import { WIZARD_STEPS, type InstallWizard } from './useInstallWizard.ts';

/** The current wizard step in the main area. */
export function WizardMain({ wizard, supportedVersions }: { readonly wizard: InstallWizard; readonly supportedVersions: readonly string[] }) {
  const { t } = useTranslation();
  const { step, source } = wizard;
  return (
    <Sheet title={t(`wizard.steps.${step}`)} aside={t('wizard.stepOf', { index: wizard.index + 1, total: WIZARD_STEPS.length })}>
      {step === 'mode' && <ModeStep mode={wizard.mode} onMode={wizard.chooseMode} />}
      {step === 'source' && (
        <SourceStep
          mode={wizard.mode}
          source={source}
          stockSource={wizard.stockSource}
          sourceSize={wizard.sourceSize}
          supportedVersions={supportedVersions}
          onSource={wizard.chooseSource}
          onStockSource={wizard.setStockSource}
          onError={wizard.report}
        />
      )}
      {step === 'method' && sourceUsable(source, wizard.stockSource) && (
        <>
          <Row label={t('copies.summary.name')}>
            <input className="input" aria-label={t('copies.summary.name')} value={wizard.name} onChange={(event) => wizard.setName(event.target.value)} />
          </Row>
          <MethodStep source={source} sourceSize={wizard.sourceSize} choice={wizard.choice} onChoice={wizard.setChoice} onError={wizard.report} />
        </>
      )}
      {step === 'data' && (
        <DataStep
          dataPath={wizard.dataPath}
          dataProblem={wizard.dataProblem}
          steamDataPath={wizard.steamDataPath}
          steamDataConfirmed={wizard.steamDataConfirmed}
          onSteamDataConfirmed={wizard.setSteamDataConfirmed}
          decalSource={wizard.decalSource}
          decalAutoDetected={wizard.decalAutoDetected}
          defaultDecalPath={wizard.decalProbePath}
          onDataPath={wizard.setDataPath}
          onDecalSource={wizard.setDecalSource}
          onError={wizard.report}
        />
      )}
      {step === 'check' && <CheckStep check={wizard.check} missingAccepted={wizard.missingAccepted} onMissingAccepted={wizard.setMissingAccepted} />}
      {step === 'installing' && <ProgressStep progress={wizard.progress} useHardLinks={wizard.choice.method === 'hardlink'} importDecals={wizard.decalSource !== null} />}
      {wizard.message && <p className="error-text" role="alert">{wizard.message}</p>}
    </Sheet>
  );
}
