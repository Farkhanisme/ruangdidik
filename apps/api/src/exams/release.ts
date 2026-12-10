export type ReleasePolicy = 'immediate' | 'after_window' | 'manual';

export function isResultReleased(input: {
  policy: ReleasePolicy;
  releasedAt: Date | null;
  scheduledEndAt: Date;
  now?: Date;
}): boolean {
  if (input.releasedAt) return true;
  if (input.policy === 'immediate') return true;
  if (input.policy === 'after_window') return (input.now ?? new Date()) >= input.scheduledEndAt;
  return false;
}
