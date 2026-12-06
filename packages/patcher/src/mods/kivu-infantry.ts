import { getFile, putFile, type Archive } from '@wto/vromfs';

export const KIVU_INFANTRY_DEPLOYMENT_SCRIPT = 'game/infantry/es/wto_kivu_deployment.das';
const RECREATE_SCRIPT = 'game/infantry/es/recreate_on_death.das';

/** A staged Human Unit can report !isAlive until its first UnitRespawn completes. */
export function keepKivuSoldierUntilDeployment(archive: Archive): void {
  const source = Buffer.from(getFile(archive, RECREATE_SCRIPT)).toString('utf8');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const checks = [
    [50, '    if (!isAlive && !reanimation__available)', '    if (!wto_kivu_waiting_for_spawn && !isAlive && !reanimation__available)'],
    [30, '  if !isAlive', '  if !wto_kivu_waiting_for_spawn && !isAlive'],
  ] as const;
  let patched = source;
  const parameter = 'playerUnit : Tag const?';
  for (const [alignment, condition, guarded] of checks) {
    const anchor = [`${parameter})`, condition].join(eol);
    if (patched.split(anchor).length !== 2)
      throw new Error(`Offline Infantry: unsupported death script in ${RECREATE_SCRIPT}`);
    patched = patched.replace(anchor, [
      `${parameter};`,
      `${' '.repeat(alignment)}wto_kivu_waiting_for_spawn : bool = false)`,
      guarded,
    ].join(eol));
  }
  putFile(archive, RECREATE_SCRIPT, Buffer.from(patched, 'utf8'));
}
