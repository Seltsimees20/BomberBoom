// What to call the keys and buttons on screen, for each of the players at this computer.

import { app } from '../app/app';
import { padMapOf, settings } from '../app/settings';
import { useStore } from '../app/store';
import { buttonName, stickName, type Pad, type PadAction } from '../input/gamepad';
import { atKeyboard } from '../input/hands';
import { keyName, type PlayerKeys } from '../input/keyboard';

export interface Device {
  /** Which of the players at this computer it is, counting from 0. */
  player: number;
  /** Their controller. Somebody alone here has the keyboard too, and sees what they have used last. */
  pad?: Pad;
  /** Their set of keys. For whoever is alone at the keyboard it is the one to walk with. */
  keys: PlayerKeys;
  isAlone: boolean;
  isFirst: boolean;
}

export function useDevices(): Device[] {
  const { hands, usesPad } = useStore(app.state);
  const { controls } = useStore(settings);
  const keyboard = atKeyboard(hands);
  return hands.map((hand, player) => {
    const nth = keyboard.indexOf(player);
    return {
      player,
      pad: hands.length > 1 || usesPad ? app.padAt(hand) : undefined,
      keys: controls.players[Math.max(0, nth)],
      isAlone: nth === 0 && keyboard.length === 1,
      isFirst: nth === 0,
    };
  });
}

export const padButton = (player: number, pad: Pad | undefined, action: PadAction) =>
  buttonName(pad, padMapOf(player, pad).buttons[action][0]);
export const padStick = (player: number, pad: Pad | undefined, use: 'walk' | 'aim') => stickName(pad, padMapOf(player, pad)[use]);

/** The key or the button to take something with. */
export const takeName = ({ player, pad, keys }: Device) => (pad ? padButton(player, pad, 'take') : keyName(keys.take));
