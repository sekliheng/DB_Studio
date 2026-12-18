import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { Workspace } from '@/features/workspace/Workspace';
import { useServerSocket } from '@/lib/useServerSocket';
import { InfoPane } from '@/features/info/InfoPane';
import { Navigator } from '@/features/navigator/Navigator';
import { DialogHost } from '@/features/connections/DialogHost';
import { Toaster } from '@/components/Toaster';
import { StatusBar } from './StatusBar';
import { Toolbar } from './Toolbar';

function ResizeHandle() {
  return (
    <Separator className="w-px bg-border outline-none transition-colors hover:bg-primary data-[separator=active]:bg-primary data-[separator=hover]:bg-primary/60" />
  );
}

export function AppShell() {
  const socket = useServerSocket(true);
  const layout = useDefaultLayout({ id: 'dbs-shell', storage: localStorage });

  return (
    <div className="flex h-full flex-col">
      <Toolbar />
      <Group
        orientation="horizontal"
        className="min-h-0 flex-1"
        defaultLayout={layout.defaultLayout}
        onLayoutChanged={layout.onLayoutChanged}
      >
        <Panel
          id="navigator"
          defaultSize="20"
          minSize={180}
          maxSize="40"
          collapsible
          collapsedSize={0}
        >
          <Navigator />
        </Panel>
        <ResizeHandle />
        <Panel id="workspace" minSize="30">
          <Workspace />
        </Panel>
        <ResizeHandle />
        <Panel id="info" defaultSize="20" minSize={200} maxSize="40" collapsible collapsedSize={0}>
          <InfoPane />
        </Panel>
      </Group>
      <StatusBar socket={socket} />
      <DialogHost />
      <Toaster />
    </div>
  );
}
