import { useEffect } from 'react';
import { app } from '../app/app';
import { useStore } from '../app/store';
import { audio } from '../audio/audio';
import { BuyMenu } from './BuyMenu';
import { Game } from './Game';
import { Home } from './Home';
import { Lobby } from './Lobby';
import { Modes } from './Modes';
import { Popups } from './Popups';
import { RoomBrowser } from './Search';
import { Settings } from './Settings';
import { Tutorial } from './Tutorial';
import { Arena } from './screen';

export function App() {
  const { screen, session, room } = useStore(app.state);
  const playing = screen === 'game' && session;
  const isPlant = room?.game === 'plant' || session?.isPlant === true;
  useEffect(() => {
    if (isPlant) audio.wantGuns(); // that takes a moment, so it begins while everybody is still in the lobby
  }, [isPlant]);
  return (
    <>
      {playing ? (
        <Game key={session.round} session={session} />
      ) : screen === 'settings' ? (
        <Arena height={760} isWide>
          <Settings />
        </Arena>
      ) : screen === 'help' ? (
        <Arena height={800} isLong>
          <Tutorial />
        </Arena>
      ) : room && screen === 'lobby' ? (
        <Arena height={760}>
          <Lobby />
        </Arena>
      ) : room && screen === 'modes' ? (
        <Arena height={620}>
          <Modes />
        </Arena>
      ) : screen === 'rooms' ? (
        <Arena height={620}>
          <RoomBrowser />
        </Arena>
      ) : (
        <Arena height={620}>
          <Home />
        </Arena>
      )}
      <BuyMenu />
      <Popups />
    </>
  );
}
