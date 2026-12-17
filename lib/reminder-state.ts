export function reminderDeliveryState(
  action: 'PAUSE' | 'RESUME',
  reminder: { dueAt: Date; nextSendAt: Date | null }
) {
  return action === 'PAUSE'
    ? { pausedAt: new Date(), nextSendAt: null }
    : { pausedAt: null, nextSendAt: reminder.nextSendAt ?? reminder.dueAt }
}
