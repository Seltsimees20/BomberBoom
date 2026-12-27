// What the buy menu offers: every weapon in one of five columns, with what it does in a sentence.

import { WEAPON, WEAPONS, type WeaponId } from './constants';

export const SHOP: { name: string; weapons: number[] }[] = (
  [
    ['Explosives', ['bomb', 'satchel', 'kamikaze']],
    ['Guns', ['gun', 'rocket', 'blockbuster']],
    ['Layers', ['carpet', 'blocklayer', 'fortify']],
    ['Strikes', ['airstrike', 'implosion']],
    ['Tricks', ['teleport', 'flashbang']],
  ] as [string, WeaponId[]][]
).map(([name, ids]) => ({ name, weapons: ids.map((id) => WEAPON[id]) }));

export const ABOUT: Record<WeaponId, string> = {
  bomb: 'Always in slot 1. Goes off after 3 seconds, in a cross. The number is how many can lie there at once.',
  satchel: 'Barely visible on the floor. Secondary fire sets it off, and so does any shot. 5 x 5 tiles.',
  kamikaze: 'Blows you up, with everything close by and in all four directions. If it gets everybody else, you win.',
  gun: 'Two bullets a second. One is enough for a player, five for a brick. Sets off bombs and satchels.',
  rocket: 'Blows a 7 x 7 hole where it hits something.',
  blockbuster: 'Flies through everything and breaks every brick on its way.',
  carpet: 'Leaves a row of live bombs behind it, until it touches a player.',
  blocklayer: 'Leaves a row of bricks behind it.',
  fortify: 'Builds a thick ring of strong bricks where you aim.',
  airstrike: 'Clears 5 x 5 tiles where you aim, even solid walls, and very fast. You can use it as soon as you have broken 5 blocks.',
  implosion: 'Pulls players and bombs in for 5 seconds where you aim.',
  teleport: 'You jump to the free tile you aim at.',
  flashbang: 'Goes off half a second after it lands and blinds everybody who can see it, whichever way they look. Only when you all have your own screen.',
};

interface Limit {
  limited: boolean;
  slots: number;
}

/** How many different weapons everybody can carry. */
export const slotsOf = ({ limited, slots }: Limit) => (limited ? slots : WEAPONS.length);

/** Whether weapons can be swapped for others on the floor: not with only the bomb, or a slot for everything. */
export const hasSwaps = ({ limited, slots }: Limit) => limited && slots > 1;

/** Two weapons trade places: inside the loadout, or one from inside with one from outside. */
export const trade = (order: number[], a: number, b: number) => order.map((weapon) => (weapon === a ? b : weapon === b ? a : weapon));
