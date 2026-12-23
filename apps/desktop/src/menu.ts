import { join } from 'node:path';
import { app, dialog, Menu, nativeImage, shell, type MenuItemConstructorOptions } from 'electron';

/**
 * Native application menu. The Edit menu's roles (undo, redo, cut, copy, paste, select all) are
 * what make ⌘C / ⌘V / ⌘X / ⌘A work on macOS, in inputs, grid cell editors and the SQL editor.
 */
export function buildMenu(opts: {
  dataDir: string;
  homepage: string;
  appRoot: string;
  migrated: boolean;
  checkForUpdates: () => void;
}): Menu {
  const mac = process.platform === 'darwin';
  const about = () =>
    void dialog.showMessageBox({
      type: 'info',
      title: `About ${app.name}`,
      icon: nativeImage.createFromPath(join(opts.appRoot, 'assets/icon.png')),
      message: `${app.name} ${app.getVersion()}`,
      detail: [
        'Database administration and development: browse, query, edit, design, compare and sync databases.',
        '',
        `Data folder: ${opts.dataDir}`,
        ...(opts.migrated ? ['Settings and connections were moved from the previous app.'] : []),
        `Electron ${process.versions.electron} · Node ${process.versions.node}`,
      ].join('\n'),
    });
  const aboutItem: MenuItemConstructorOptions = { label: `About ${app.name}`, click: about };
  const updatesItem: MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    click: opts.checkForUpdates,
  };
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              aboutItem,
              updatesItem,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide', label: `Hide ${app.name}` },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit', label: `Quit ${app.name}` },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Data Folder', click: () => void shell.openPath(opts.dataDir) },
        { type: 'separator' },
        // Ctrl/Cmd+W belongs to the app: it closes a tab.
        mac ? { role: 'close', accelerator: 'Shift+Cmd+W' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    mac
      ? { role: 'windowMenu' }
      : { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
    {
      role: 'help',
      submenu: [
        { label: 'Project on GitHub', click: () => void shell.openExternal(opts.homepage) },
        { type: 'separator' },
        ...(mac ? [] : [updatesItem]),
        aboutItem,
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
