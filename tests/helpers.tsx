import { render, type RenderResult } from '@testing-library/react';
import { StoreProvider, useStore } from '../src/state/store';
import type { AppState } from '../src/types/domain';

export function StateProbe() {
  const { state } = useStore();
  return (
    <div data-testid="state-probe" data-module={state.activeModule} data-projects={state.projects.length} data-clips={state.timeline.clips.length} data-create-dialog={String(state.createProjectDialog)} />
  );
}

export function renderWithStore(ui: React.ReactNode, seedState?: AppState): RenderResult {
  window.localStorage.clear();
  return render(
    <StoreProvider seedState={seedState}>
      {ui}
      <StateProbe />
    </StoreProvider>,
  );
}
