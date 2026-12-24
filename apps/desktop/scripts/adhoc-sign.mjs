// electron-builder afterPack hook: ad-hoc sign the macOS app. Without a certificate electron-builder
// skips signing, and the leftover signature of the Electron binary no longer matches the bundle:
// macOS then calls a downloaded app "damaged" and offers no "Open Anyway". With a certificate,
// electron-builder signs over this afterwards.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

export default async function adhocSign({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin') return;
  const app = join(appOutDir, `${packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
}
