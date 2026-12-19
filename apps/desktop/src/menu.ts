import { app, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';

/** Native application menu. Editing roles keep copy/paste working in inputs and the SQL editor. */
export function buildMenu(opts: { dataDir: string; homepage: string }): Menu {
  const mac = process.platform === 'darwin';
  const about = () =>
    void dialog.showMessageBox({
      type: 'info',
      title: `About ${app.name}`,
      message: `${app.name} ${app.getVersion()}`,
      detail: `Data folder: ${opts.dataDir}\nElectron ${process.versions.electron} · Node ${process.versions.node}`,
    });
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { label: `About ${app.name}`, click: about },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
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
        ...(mac ? [] : [{ label: `About ${app.name}`, click: about }]),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
