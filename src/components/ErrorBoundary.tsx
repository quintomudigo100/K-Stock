import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('K-STOCK ErrorBoundary:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090C10] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#11161F] border border-[#232B38] rounded-lg p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Exchange Session Interrupted</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              {this.state.errorMessage.length > 260
                ? `${this.state.errorMessage.slice(0, 260)}...`
                : this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors whitespace-nowrap"
            >
              Restore Terminal
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
