import { useWorkspace } from '@/stores/workspace';

/** Open (or focus) a model's diagram tab. */
export function openModel(id: string, name: string): void {
  useWorkspace
    .getState()
    .openTab({ id: `model-${id}`, kind: 'model', title: name, state: { modelId: id } });
}

/** Open (or focus) the list of saved models. */
export function openModelsTab(): void {
  useWorkspace
    .getState()
    .openTab({ kind: 'models', title: 'model.tabTitle', translate: true }, { singleton: true });
}
