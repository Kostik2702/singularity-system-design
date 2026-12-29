import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { SHEET_LAST } from '@/canvas/metrics';
import { WaypointHandles } from './waypoint-handles';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

/** The handle of one bend that stands at the right limit of the sheet. */
function mountAtLimit() {
  const send = vi.fn();

  render(
    <ReactFlowProvider>
      <svg>
        <WaypointHandles
          edgeId="e_1"
          waypoints={[{ x: SHEET_LAST, y: 0 }]}
          send={send}
          onMoving={vi.fn()}
        />
      </svg>
    </ReactFlowProvider>,
  );

  return { send, handle: screen.getByTestId('canvas-waypoint') };
}

describe('WaypointHandles: an arrow key on a bend at the limit of the sheet', () => {
  it('sends no command for the arrow that cannot move the bend', () => {
    const { send, handle } = mountAtLimit();

    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends one for the arrow that leads back from the limit', () => {
    const { send, handle } = mountAtLimit();

    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
