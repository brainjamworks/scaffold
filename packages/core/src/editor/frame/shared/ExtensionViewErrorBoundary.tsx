import { Component, type ReactNode } from "react";

import { Button } from "@/ui/components/Button/Button";

interface ExtensionViewErrorBoundaryProps {
  readonly kind: "block" | "layout" | "section" | "surface";
  readonly children: ReactNode;
  readonly renderFallback: (message: ReactNode) => ReactNode;
}

export class ExtensionViewErrorBoundary extends Component<
  ExtensionViewErrorBoundaryProps,
  { readonly failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: true } {
    return { failed: true };
  }

  private readonly retry = (): void => {
    this.setState({ failed: false });
  };

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;

    // React reports the original thrown value to the root's onCaughtError handler.
    return this.props.renderFallback(
      <span contentEditable={false}>
        <span role="alert">This {this.props.kind} could not be displayed.</span>
        <Button type="button" size="sm" variant="ghost" onClick={this.retry}>
          Retry
        </Button>
      </span>,
    );
  }
}
