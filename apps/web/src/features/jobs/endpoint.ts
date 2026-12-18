import { useCapabilities, useConnections } from '@/features/connections/api';
import type { EndpointInit } from './store';

/** True when the endpoint has every level its engine needs. */
export function useEndpointReady(value: EndpointInit): boolean {
  const conns = useConnections();
  const conn = conns.data?.connections.find((c) => c.id === value.connectionId);
  const caps = useCapabilities(conn?.engine);
  if (!conn || !caps) return false;
  if (caps.databases && !value.database) return false;
  if (caps.schemas && !value.schema) return false;
  return true;
}
