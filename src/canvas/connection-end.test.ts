import { describe, expect, it, vi } from 'vitest';
import { nodeIdAtRelease, releasePoint, topNodeId } from './connection-end';

function nodeBody(id: string): HTMLElement {
  const body = document.createElement('div');

  body.dataset.nodeId = id;
  const inner = document.createElement('span');

  body.append(inner);
  document.body.append(body);

  return inner;
}

function plain(): HTMLElement {
  const element = document.createElement('div');

  document.body.append(element);

  return element;
}

/** jsdom builds no TouchEvent with touches, and the lookup reads only `changedTouches`. */
function touchEnd(changed: { clientX: number; clientY: number }[]): TouchEvent {
  const event = new Event('touchend');

  Object.defineProperties(event, {
    changedTouches: { value: changed },
    touches: { value: [] },
  });

  return event as unknown as TouchEvent;
}

describe('releasePoint', () => {
  it('is the client point of a mouse event', () => {
    expect(releasePoint(new MouseEvent('mouseup', { clientX: 12, clientY: 34 }))).toEqual({
      x: 12,
      y: 34,
    });
  });

  it('is the first changed touch of a touch that ended, which has no touches left', () => {
    expect(releasePoint(touchEnd([{ clientX: 56, clientY: 78 }]))).toEqual({ x: 56, y: 78 });
  });

  it('is null for a touch event that reports no changed touch', () => {
    expect(releasePoint(touchEnd([]))).toBeNull();
  });
});

describe('topNodeId', () => {
  it('is the node of the first element that is a part of a node', () => {
    expect(topNodeId([plain(), nodeBody('n_a'), nodeBody('n_b')])).toBe('n_a');
  });

  it('is null when no element belongs to a node', () => {
    expect(topNodeId([plain(), plain()])).toBeNull();
    expect(topNodeId([])).toBeNull();
  });
});

describe('nodeIdAtRelease', () => {
  const doc = (elements: Element[]) => ({ elementsFromPoint: vi.fn(() => elements) });

  it('asks for the elements at the point of the release, not at the target of the event', () => {
    const hit = doc([nodeBody('n_a')]);
    const event = new MouseEvent('mouseup', { clientX: 5, clientY: 6 });

    expect(nodeIdAtRelease(event, hit)).toBe('n_a');
    expect(hit.elementsFromPoint).toHaveBeenCalledWith(5, 6);
  });

  it('reads the point of a touch from changedTouches', () => {
    const hit = doc([nodeBody('n_a')]);

    expect(nodeIdAtRelease(touchEnd([{ clientX: 7, clientY: 8 }]), hit)).toBe('n_a');
    expect(hit.elementsFromPoint).toHaveBeenCalledWith(7, 8);
  });

  it('is null over the empty sheet', () => {
    expect(nodeIdAtRelease(new MouseEvent('mouseup'), doc([plain()]))).toBeNull();
  });

  it('is null, and asks nothing, where the document cannot tell what lies at a point', () => {
    expect(nodeIdAtRelease(new MouseEvent('mouseup'), {})).toBeNull();
  });

  it('is null for a touch without a point', () => {
    const hit = doc([nodeBody('n_a')]);

    expect(nodeIdAtRelease(touchEnd([]), hit)).toBeNull();
    expect(hit.elementsFromPoint).not.toHaveBeenCalled();
  });
});
