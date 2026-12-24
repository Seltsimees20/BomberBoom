import { app } from '../app/app';
import { useStore } from '../app/store';
import { Game } from './Game';
import { Home } from './Home';
import { Lobby } from './Lobby';
import { Popups } from './Popups';
import { Settings } from './Settings';
import { Arena } from './screen';

export function App() {
  const { screen, session, room } = useStore(app.state);
  const playing = screen === 'game' && session;
  return (
    <>
      {playing ? (
        <Game key={session.round} session={session} />
      ) : screen === 'settings' ? (
        <Arena height={760}>
          <Settings />
        </Arena>
      ) : room && screen === 'lobby' ? (
        <Arena height={760}>
          <Lobby />
        </Arena>
      ) : (
        <Arena height={620}>
          <Home />
        </Arena>
      )}
      <Popups />
    </>
  );
}
