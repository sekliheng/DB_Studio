import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuthConfig } from '@/features/auth/hooks';
import { DATE_FORMATS, formatDate } from '@/lib/date-format';
import type { CommandId } from '@/lib/shortcuts';
import { useSettings, type GridDensity, type Theme } from '@/stores/settings';
import { ShortcutEditor } from './ShortcutEditor';

const SAMPLE = '2026-03-09 14:05:07';
const SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20];

/** Personal settings of this browser. They apply at once; there is nothing to save. */
export default function PreferencesDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const s = useSettings();
  const desktop = useAuthConfig().data?.desktop ?? false;
  const [recording, setRecording] = useState<CommandId | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={t('preferences.title')}
        description={t('preferences.body')}
        className="max-w-2xl"
        onEscapeKeyDown={(e) => recording && e.preventDefault()}
      >
        <DialogBody className="space-y-6">
          <section aria-labelledby="pref-display" className="space-y-3">
            <h3 id="pref-display" className="text-sm font-semibold">
              {t('preferences.display')}
            </h3>
            <Field label={t('theme.label')} htmlFor="pref-theme">
              <Select
                id="pref-theme"
                value={s.theme}
                onChange={(e) => s.setTheme(e.target.value as Theme)}
              >
                {(['light', 'dark', 'system'] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`theme.${v}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('preferences.fontSize')} htmlFor="pref-font">
              <Select
                id="pref-font"
                value={s.fontSize}
                onChange={(e) => s.setFontSize(Number(e.target.value))}
              >
                {SIZES.map((v) => (
                  <option key={v} value={v}>
                    {v} px
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('preferences.density')} htmlFor="pref-density">
              <Select
                id="pref-density"
                value={s.gridDensity}
                onChange={(e) => s.setGridDensity(e.target.value as GridDensity)}
              >
                {(['compact', 'normal', 'comfortable'] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`preferences.densities.${v}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t('preferences.dateFormat')}
              htmlFor="pref-date"
              hint={t('preferences.dateHint')}
            >
              <Select
                id="pref-date"
                value={s.dateFormat}
                onChange={(e) => s.setDateFormat(e.target.value)}
              >
                {DATE_FORMATS.map((v) => (
                  <option key={v} value={v}>
                    {v ? formatDate(SAMPLE, v) : t('preferences.dateRaw')}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('preferences.nullDisplay')} htmlFor="pref-null">
              <Input
                id="pref-null"
                maxLength={20}
                value={s.nullDisplay}
                onChange={(e) => s.setNullDisplay(e.target.value)}
              />
            </Field>
            <Checkbox
              label={t('preferences.pasteNullAsNull')}
              checked={s.pasteNullAsNull}
              onChange={(e) => s.setPasteNullAsNull(e.target.checked)}
            />
          </section>
          <section aria-labelledby="pref-keys" className="space-y-1">
            <h3 id="pref-keys" className="text-sm font-semibold">
              {t('preferences.shortcuts')}
            </h3>
            {!desktop && (
              <p className="text-xs text-muted-foreground">{t('shortcuts.browserNote')}</p>
            )}
            <ShortcutEditor recording={recording} onRecording={setRecording} />
          </section>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
