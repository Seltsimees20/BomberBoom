// What the buy menu offers: every weapon in one of five columns, with what it does in a sentence.

import { WEAPON, WEAPONS, type WeaponId } from './constants';

export const SHOP: { name: string; weapons: number[] }[] = (
  [
    ['Explosives', ['bomb', 'c4', 'kamikaze']],
    ['Guns', ['gun', 'rocket', 'blockbuster']],
    ['Layers', ['carpet', 'blocklayer', 'fortify']],
    ['Strikes', ['airstrike', 'implosion']],
    ['Tricks', ['teleport', 'flashbang']],
  ] as [string, WeaponId[]][]
).map(([name, ids]) => ({ name, weapons: ids.map((id) => WEAPON[id]) }));

export const ABOUT: Record<WeaponId, string> = {
  bomb: 'Goes off after 3 seconds, in a cross. The number is how many can lie there at once.',
  c4: 'Barely visible on the floor. Secondary fire sets it off, and so does any shot. 5 x 5 tiles.',
  kamikaze: 'Blows you up, with everything close by and in all four directions. If it gets everybody else, you win.',
  gun: 'One bullet for a player, five for a brick. Sets off bombs and C4.',
  rocket: 'Blows a 7 x 7 hole where it hits something.',
  blockbuster: 'Flies through everything and breaks every brick on its way.',
  carpet: 'Leaves a row of live bombs behind it, until it touches a player.',
  blocklayer: 'Leaves a row of bricks behind it.',
  fortify: 'Builds a thick ring of strong bricks where you aim.',
  airstrike: 'Clears 9 x 9 tiles where you aim, even solid walls.',
  implosion: 'Pulls players and bombs in for 5 seconds where you aim.',
  teleport: 'You jump to the free tile you aim at.',
  flashbang: 'Blinds everybody who can see it, whichever way they look. Only in online games.',
};

/** How many different weapons everybody can carry. */
export const slotsOf = ({ limited, slots }: { limited: boolean; slots: number }) => (limited ? slots : WEAPONS.length);

/** Two weapons trade places: inside the loadout, or one from inside with one from outside. */
export const trade = (order: number[], a: number, b: number) => order.map((weapon) => (weapon === a ? b : weapon === b ? a : weapon));
