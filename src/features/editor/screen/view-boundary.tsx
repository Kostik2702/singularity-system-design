import { Component } from 'react';
import type {
  ViewBoundaryProps,
  ViewBoundaryState,
} from '@/common/types/features/editor/screen/view-boundary';

/**
 * A chunk that does not load or a view that fails to draw must not take the editor down: the user
 * sees the schema again, with a notice.
 */
export class ViewBoundary extends Component<ViewBoundaryProps, ViewBoundaryState> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  override render() {
    return this.state.hasFailed ? null : this.props.children;
  }
}
