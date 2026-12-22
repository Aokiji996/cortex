/**
 * Keeps a figure's error to that figure. React takes down the whole tree an error was thrown in, and
 * the figures of a page are one tree (../../part/src/index.tsx): without this, one figure's fault
 * would leave the page without any, and without a word.
 */
import { Component, type ReactNode } from 'react';
import { FailureCard } from './FailureCard';
import styles from './FailureCard.module.css';

/**
 * Renders its children; once one of them throws while it is drawn, the card of the reason `stopped`
 * with the error's first line, and "Draw it again", which draws them anew.
 */
export class Stopped extends Component<{ children?: ReactNode }, { why?: string }> {
  override state: { why?: string } = {};

  static getDerivedStateFromError(error: unknown): { why: string } {
    const said = error instanceof Error ? error.message : String(error);
    return { why: said.split(/\n|(?<=\.)\s/)[0] || 'an error' };
  }

  override render(): ReactNode {
    if (this.state.why === undefined) return this.props.children;
    return (
      <>
        <FailureCard reason="stopped" detail={this.state.why} />
        <button type="button" className={styles.again} onClick={() => this.setState({ why: undefined })}>
          Draw it again
        </button>
      </>
    );
  }
}
