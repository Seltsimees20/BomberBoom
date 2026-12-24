import { app } from '../app/app';
import { useStore } from '../app/store';
import { Game } from './Game';
import { Home } from './Home';
import { Lobby } from './Lobby';
import { Popups } from './Popups';
import { Settings } from './Settings';

export function App() {
  const { screen, session, room } = useStore(app.state);
  const playing = screen === 'game' && session;
  return (
    <>
      {playing ? (
        <Game key={session.round} session={session} />
      ) : (
        <div className="arena grid place-items-center px-3 py-6 sm:px-8 sm:py-10">
          {screen === 'settings' ? <Settings /> : room && screen === 'lobby' ? <Lobby /> : <Home />}
        </div>
      )}
      <Popups />
    </>
  );
}
