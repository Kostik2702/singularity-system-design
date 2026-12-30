import { Component } from 'react';
import type { ScreenBoundaryProps, ScreenBoundaryState } from '@/common/types/app/screen-boundary';
import { ErrorPanel } from './error-panel';

export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  private retry = () => this.setState({ hasFailed: false });

  private back = () => {
    this.setState({ hasFailed: false });
    this.props.onBack();
  };

  override render() {
    if (this.state.hasFailed) {
      return <ErrorPanel onRetry={this.retry} onBack={this.back} />;
    }

    return this.props.children;
  }
}
