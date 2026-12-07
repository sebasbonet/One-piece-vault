import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  firestorePath: string | null;
  operationType: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      firestorePath: null,
      operationType: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let errorMessage = error.message || 'An unexpected error occurred.';
    let firestorePath: string | null = null;
    let operationType: string | null = null;

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        path?: string | null;
        operationType?: string;
      };
      if (parsed && typeof parsed === 'object' && parsed.error) {
        errorMessage = parsed.error;
        firestorePath = parsed.path ?? null;
        operationType = parsed.operationType ?? null;
      }
    } catch {
      // Plain error message
    }

    return {
      hasError: true,
      errorMessage,
      firestorePath,
      operationType,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  handleReload = (): void => {
    this.setState({
      hasError: false,
      errorMessage: '',
      firestorePath: null,
      operationType: null,
    });
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FA] dark:bg-[#0B101B]">
        <div className="w-full max-w-md bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
          <div className="flex items-center gap-3 text-[#C81E2B] mb-4">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Something went wrong
            </h1>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
            {this.state.errorMessage}
          </p>

          {(this.state.operationType || this.state.firestorePath) && (
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3 mb-5 break-all">
              {this.state.operationType && <div>Operation: {this.state.operationType}</div>}
              {this.state.firestorePath && <div>Path: {this.state.firestorePath}</div>}
            </div>
          )}

          <button
            type="button"
            onClick={this.handleReload}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
          >
            <RotateCcw className="w-4 h-4" />
            Reload application
          </button>
        </div>
      </div>
    );
  }
}
