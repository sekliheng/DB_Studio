import { create } from 'zustand';

/** App-wide overlays that any feature may open. */
export const useOverlay = create<{ open: 'palette' | 'preferences' | null }>()(() => ({
  open: null,
}));
export const openOverlay = (open: 'palette' | 'preferences' | null) =>
  useOverlay.setState({ open });
