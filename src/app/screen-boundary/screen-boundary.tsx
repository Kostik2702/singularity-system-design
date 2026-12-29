import { Component } from 'react';
import type {
  ScreenBoundaryProps,
  ScreenBoundaryState,
} from '../../common/types/app/screen-boundary';
import { ErrorPanel } from './error-panel';

/** Catches a screen that throws while rendering; the rest of the app keeps running. */
export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  private retry = () => this.setState({ failed: false });

  private back = () => {
    this.setState({ failed: false });
    this.props.onBack();
  };

  override render() {
    if (this.state.failed) {
      return <ErrorPanel onRetry={this.retry} onBack={this.back} />;
    }

    return this.props.children;
  }
}
