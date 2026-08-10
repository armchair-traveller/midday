export type ExportNotificationSettings = {
  accountantEmail?: string;
  sendEmail: boolean;
};

export function shouldSendExportNotification(
  settings: ExportNotificationSettings,
): boolean {
  return settings.sendEmail && Boolean(settings.accountantEmail);
}
