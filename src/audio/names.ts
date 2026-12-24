/** The names of all sound effects. In its own file, so the game rules need nothing else from here. */
export const SFX = [
  'playerMove',
  'uiClick',
  'placeBomb',
  'explosion',
  'powerUp',
  'playerDie',
  'shootGun',
  'shootRocket',
  'victory',
  'gameOver',
  'gameStart',
  'weaponSwitch',
  'weaponEmpty',
  'teleport',
  'vortexAppear',
  'fortify',
  'blockPlace',
  'projectileHit',
  'airstrikeConfirm',
] as const;

export type SfxName = (typeof SFX)[number];
