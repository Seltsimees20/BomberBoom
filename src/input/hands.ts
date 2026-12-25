// Who plays with what: which of the players at this computer has which controller in their hands.
// Everybody else uses the keyboard.

/** A controller by its number in this browser, or null for the keyboard. */
export type Hand = number | null;

/** The players who use the keyboard, the first one first. Whoever is alone can always use both. */
export const atKeyboard = (hands: Hand[]): number[] =>
  hands.length === 1 ? [0] : hands.flatMap((hand, player) => (hand === null ? [player] : []));

/** A controller that a player has chosen in the settings, for finding it again another day. Of those with
 *  the same name it is the nth, counting from 0. */
export interface ChosenPad {
  id: string;
  isStandard: boolean;
  nth: number;
}

/** What a player has chosen: a controller that is there, or null for the keyboard. Undefined: nothing, so
 *  they get whichever they press a button on. */
export type Wish = Hand | undefined;

type There = Omit<ChosenPad, 'nth'> & { index: number };
const isLike = (pad: There, { id, isStandard }: Omit<ChosenPad, 'nth'>) => pad.id === id && pad.isStandard === isStandard;

/** For the settings, see ChosenPad. */
export const describePad = (pad: There, all: There[]): ChosenPad => ({
  id: pad.id,
  isStandard: pad.isStandard,
  nth: all.filter((other) => isLike(other, pad)).indexOf(pad),
});

/**
 * Finds the controllers that the players have chosen, among those that are there. Of several with the same
 * name, everybody keeps the one they had before. And if there are not as many as there were on the day they
 * were chosen, then any of them will do that is not in somebody else's `hands`.
 */
export function findWishes(chosen: (ChosenPad | 'keyboard' | null)[], pads: There[], before: Wish[], hands: Hand[]): Wish[] {
  const wishes = chosen.map((choice, player): Wish => {
    if (choice === null || choice === 'keyboard') return choice === null ? undefined : null;
    const same = pads.find((pad) => pad.index === before[player]);
    return same && isLike(same, choice) ? same.index : undefined;
  });
  for (const isExact of [true, false]) {
    chosen.forEach((choice, player) => {
      if (choice === null || choice === 'keyboard' || wishes[player] !== undefined) return;
      const alike = pads.filter((pad) => isLike(pad, choice));
      const isHeld = (pad: There) => hands.some((hand, other) => hand === pad.index && other !== player);
      const possible = isExact ? alike.slice(choice.nth, choice.nth + 1) : alike.filter((pad) => !isHeld(pad));
      wishes[player] = possible.find((pad) => !wishes.includes(pad.index))?.index;
    });
  }
  return wishes;
}

export class Hands {
  /** One for each player at this computer. */
  list: Hand[] = [];
  /** Their seats in the room, to tell who is new. */
  private seats: number[] = [];
  /** A controller that is waiting for a player of its own. */
  private waiting: Hand = null;
  /** The one that was picked up last. Whoever opens another room alone goes on with it. */
  private last: Hand = null;
  /** What the players have chosen in the settings, also those who are not here (yet). */
  private wishes: Wish[] = [];

  /** The player who has chosen this controller, or -1. */
  chooserOf(pad: Hand) {
    return pad === null ? -1 : this.wishes.indexOf(pad);
  }

  /** Players have come or gone at this computer. Returns who is new here, if anybody, counting from 0. */
  follow(seats: number[]): number | null {
    const { list, seats: before, waiting } = this;
    const added = seats.findIndex((id) => !before.includes(id));
    this.seats = seats;
    this.list = seats.map((id) => list[before.indexOf(id)] ?? null);
    if (added < 0) return null;
    const wish = this.wishes[added];
    this.waiting = null;
    if (waiting !== null) this.give(added, waiting);
    else if (wish !== undefined) this.give(added, wish);
    else if (before.length === 0) this.list[added] = this.chooserOf(this.last) < 0 ? this.last : null;
    // They were alone, with a controller and the keyboard. Now one of the two is for the new one.
    else if (before.length === 1 && this.wishes[0] === undefined) this.give(added, this.list[0]);
    return added;
  }

  /** What the players have chosen in the settings, see findWishes. As soon as their controller turns up they
   *  get it, unless they play with another one by now. Returns who has just got theirs. */
  wish(wishes: Wish[], isThere: (pad: number) => boolean): number[] {
    const before = this.wishes;
    this.wishes = wishes;
    return this.list.flatMap((hand, player) => {
      const wish = wishes[player];
      const isNews = typeof wish === 'number' && wish !== before[player] && !this.list.includes(wish);
      if (!isNews || (hand !== null && isThere(hand))) return [];
      this.list = this.list.with(player, wish);
      return [player];
    });
  }

  /**
   * Somebody has pressed a button on a controller that nobody plays with. It goes to whoever has chosen it or
   * has lost theirs, or else to the last player at the keyboard who has not chosen that. But not in the
   * middle of a round, if they have the keyboard to themselves and others are playing with controllers.
   * Returns which player it is, or null if there is none: then a controller waits for a new one.
   */
  pickUp(pad: number, isThere: (pad: number) => boolean, { isPlaying = false, canJoin = true } = {}): number | null {
    this.last = pad;
    const give = (player: number) => {
      this.list = this.list.with(player, pad);
      return player;
    };
    const chooser = this.chooserOf(pad);
    const isHere = (player: number) => player >= 0 && player < this.list.length;
    const isFree = (hand: Hand) => hand === null || !isThere(hand);
    if (isHere(chooser) && isFree(this.list[chooser])) return give(chooser);
    const lost = this.list.findIndex((hand) => hand !== null && isFree(hand));
    if (lost >= 0) return give(lost);
    if (isHere(chooser) && !isPlaying) {
      // Everybody presses a button in their own time, so somebody else may have come as this player before.
      // They become the one who has chosen what they have, and so on. The last one needs a new player.
      let spare: Hand = pad;
      for (let player = chooser; isHere(player); player = this.chooserOf(spare)) {
        const next: Hand = this.list[player];
        this.list = this.list.with(player, spare);
        spare = next;
      }
      if (isFree(spare) || !canJoin) return chooser;
      this.waiting = spare;
      return null;
    }
    const keyboard = this.list.flatMap((hand, player) => (hand === null ? [player] : []));
    const isTaken = isPlaying && keyboard.length === 1 && this.list.length > 1;
    const player = keyboard.findLast((other) => this.wishes[other] !== null);
    if (player !== undefined && !isTaken && (chooser < 0 || !canJoin)) return give(player);
    this.waiting = pad;
    return null;
  }

  /** Whoever is alone here goes on with the keys, because somebody else comes with another controller. */
  keepKeyboard() {
    if (this.list.length === 1 && this.wishes[0] === undefined) this.list = [null];
  }

  /** The next thing to play with for one of the players: the keyboard, or one of these controllers. */
  change(player: number, pads: number[]) {
    const choices: Hand[] = [null, ...pads];
    this.give(player, choices[(choices.indexOf(this.list[player]) + 1) % choices.length]);
  }

  /** Whoever has it already gets what this player had. */
  private give(player: number, next: Hand) {
    const old = this.list[player];
    this.list = this.list.map((hand, i) => (i === player ? next : hand === next && next !== null ? old : hand));
  }

  /** Chosen in the settings just now, so it counts at once. For a player who is not here (yet) it is put
   *  aside. */
  choose(player: number, next: Hand) {
    if (player < this.list.length) this.give(player, next);
    else if (next !== null) this.putDown([next]);
  }

  /** Whoever had one of these controllers goes on with the keyboard. */
  putDown(pads: number[]) {
    this.list = this.list.map((hand) => (hand !== null && pads.includes(hand) ? null : hand));
    if (this.last !== null && pads.includes(this.last)) this.last = null;
    if (this.waiting !== null && pads.includes(this.waiting)) this.waiting = null;
  }
}
