import { Component, type ReactNode } from 'react';

interface Props {
  /** Called once with the error; the owner switches the view away, which unmounts the boundary. */
  onError(error: unknown): void;
  children: ReactNode;
}

/**
 * Around the contracts view (Р-07): a chunk that does not load or a view that fails to draw must not take
 * the editor down with it. What the user sees is the schema again, with a notice.
 */
export class ViewBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
