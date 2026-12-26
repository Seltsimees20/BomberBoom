// A road is one way for two browsers to reach each other: directly, or over the relay.
// See link.ts, which picks one and changes to the other when it has to.

export interface Road {
  /** Both ends are there. */
  readonly ready: boolean;
  /** Arrives, and in order, as long as the road holds. */
  send(text: string): void;
  /** May get lost, never waits. */
  sendFast(data: ArrayBuffer): void;
  /** Somebody's voice. It may come a moment later, but not much. Arrives like something fast. */
  sendVoice(data: ArrayBuffer): void;
  close(): void;
}

export interface RoadEvents {
  /** Both ends are there. Can happen again, after a road that broke is repaired. */
  onReady(): void;
  onText(text: string): void;
  onFast(data: ArrayBuffer): void;
  /** The other side has torn the road down. */
  onGone(): void;
}
