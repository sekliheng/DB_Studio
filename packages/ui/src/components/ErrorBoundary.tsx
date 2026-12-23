import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '@/i18n';
import { Button } from '@/components/ui/button';
import { ErrorBox } from './ErrorBox';

/** Keeps a failing view from taking the whole app down; "Retry" renders it again. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">{i18n.t('common.error')}</h2>
        <ErrorBox error={this.state.error} />
        <Button size="sm" variant="outline" onClick={() => this.setState({ error: undefined })}>
          {i18n.t('common.retry')}
        </Button>
      </div>
    );
  }
}
