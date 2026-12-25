// Who plays with what: which of the players at this computer has which controller in their hands.
// Everybody else uses the keyboard.

/** A controller by its number in this browser, or null for the keyboard. */
export type Hand = number | null;

/** The players who use the keyboard, the first one first. Whoever is alone can always use both. */
export const atKeyboard = (hands: Hand[]): number[] =>
  hands.length === 1 ? [0] : hands.flatMap((hand, player) => (hand === null ? [player] : []));

export class Hands {
  /** One for each player at this computer. */
  list: Hand[] = [];
  /** Their seats in the room, to tell who is new. */
  private seats: number[] = [];
  /** A controller that is waiting for a player of its own. */
  private waiting: Hand = null;
  /** The one that was picked up last. Whoever opens another room alone goes on with it. */
  private last: Hand = null;

  /** Players have come or gone at this computer. */
  follow(seats: number[]) {
    const { list, seats: before } = this;
    const added = seats.findIndex((id) => !before.includes(id));
    this.seats = seats;
    this.list = seats.map((id) => list[before.indexOf(id)] ?? null);
    if (added < 0) return;
    if (this.waiting !== null) this.list[added] = this.waiting;
    else if (before.length === 0) this.list[added] = this.last;
    else if (before.length === 1 && this.list[0] !== null) {
      // They were alone, with a controller and the keyboard. Now one of the two is for the new one.
      this.list[added] = this.list[0];
      this.list[0] = null;
    }
    this.waiting = null;
  }

  /**
   * Somebody has picked up a controller that nobody plays with. It goes to whoever has lost theirs, or
   * else to the last player at the keyboard. Returns false if there is neither: then it waits for a new
   * player.
   */
  pickUp(pad: number, isThere: (pad: number) => boolean): boolean {
    this.last = pad;
    const lost = this.list.findIndex((hand) => hand !== null && !isThere(hand));
    const player = lost >= 0 ? lost : this.list.lastIndexOf(null);
    if (player < 0) {
      this.waiting = pad;
      return false;
    }
    this.list = this.list.with(player, pad);
    return true;
  }

  /** The next thing to play with for one of the players: the keyboard, or one of these controllers. Whoever
   *  has it already gets theirs for it. */
  change(player: number, pads: number[]) {
    const old = this.list[player];
    const choices: Hand[] = [null, ...pads];
    const next = choices[(choices.indexOf(old) + 1) % choices.length];
    this.list = this.list.map((hand, i) => (i === player ? next : hand === next && next !== null ? old : hand));
  }

  /** Whoever had one of these controllers goes on with the keyboard. */
  putDown(pads: number[]) {
    this.list = this.list.map((hand) => (hand !== null && pads.includes(hand) ? null : hand));
    if (this.last !== null && pads.includes(this.last)) this.last = null;
    if (this.waiting !== null && pads.includes(this.waiting)) this.waiting = null;
  }
}
