import { AiSection } from './AiSettings';
import { SmtpSection } from './SmtpSettings';
import { UpdatesSection } from '@/features/updates/UpdatesSection';

/** Settings: updates, AI assistant and SMTP for notifications. */
export function SettingsTab() {
  return (
    <div className="max-w-3xl space-y-4 p-6">
      <UpdatesSection />
      <AiSection />
      <SmtpSection />
    </div>
  );
}
