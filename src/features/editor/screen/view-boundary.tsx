import { Component } from 'react';
import type {
  ViewBoundaryProps,
  ViewBoundaryState,
} from '../../../common/types/features/editor/view-boundary';

/**
 * Around the contracts view (Р-07): a chunk that does not load or a view that fails to draw must not take
 * the editor down with it. What the user sees is the schema again, with a notice.
 */
export class ViewBoundary extends Component<ViewBoundaryProps, ViewBoundaryState> {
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
