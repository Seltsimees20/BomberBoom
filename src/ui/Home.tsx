import { app } from '../app/app';
import { useStore } from '../app/store';
import { install, installer, useIsOnline } from '../app/webapp';
import { Logo } from './Logo';
import { NameField } from './NameField';
import { Button, SoundButton } from './parts';
import { canFullscreen, toggleFullscreen } from './screen';

export function Home() {
  const { waitingFor, nameState } = useStore(app.state);
  const { offer } = useStore(installer);
  const isOnline = useIsOnline();
  const ready = nameState === 'mine';
  const go = () => {
    if (!waitingFor) app.openLobby();
    else if (ready) app.confirmName();
  };
  return (
    <main className="flex w-full flex-col items-center justify-center gap-8">
      <Logo />
      <div className="flex w-full max-w-[520px] flex-col gap-3">
        {waitingFor && (
          <p className="border-4 border-yellow-500 bg-yellow-500/15 p-4 text-xs text-yellow-200">
            {waitingFor} invited you to play. Pick a username to join.
          </p>
        )}
        <NameField onEnter={go} />
        {waitingFor ? (
          <>
            <Button look="main" big disabled={!ready} data-main onClick={go}>
              {`Join ${waitingFor}`}
            </Button>
            <Button onClick={() => app.forgetLink()}>Not now</Button>
          </>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Button look="main" big className="!px-2" data-main onClick={go}>
              Play
            </Button>
            <Button look="go" big className="!px-2" onClick={() => app.browse()}>
              Rooms
            </Button>
          </div>
        )}
        <Button look="brick" onClick={() => app.go('help')}>
          How to play
        </Button>
        <div className={`grid gap-3 ${canFullscreen ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <Button className="!px-1 max-sm:!text-[10px]" onClick={() => app.go('settings')}>
            Settings
          </Button>
          <SoundButton className="!px-1 max-sm:!text-[10px]" />
          {canFullscreen && (
            <Button className="!px-1 max-sm:!text-[10px]" onClick={toggleFullscreen}>
              Full screen
            </Button>
          )}
        </div>
        {offer && <Button onClick={install}>Install as an app</Button>}
        <p className="mt-4 text-[10px] leading-5 text-gray-400">
          {isOnline
            ? 'Play is for you and your friends: up to 8 online, 4 at one computer, or both together. In Rooms you can join others, or make a room that anybody can join.'
            : 'Without internet you can practice, or play with up to 4 people at this computer. Just click Play.'}
          {offer && ' Installed, the game has its own icon and window. It starts without internet, too.'}
        </p>
      </div>
    </main>
  );
}
