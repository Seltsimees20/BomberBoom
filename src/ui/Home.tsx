import { app } from '../app/app';
import { useStore } from '../app/store';
import { Logo } from './Logo';
import { NameField } from './NameField';
import { Button, SoundButton } from './parts';

export function Home() {
  const { waitingFor, nameState } = useStore(app.state);
  const ready = nameState === 'mine';
  const go = () => {
    if (!waitingFor) app.openLobby();
    else if (ready) app.confirmName();
  };
  return (
    <main className="flex w-full max-w-[1120px] flex-col items-center gap-8">
      <Logo />
      <div className="flex w-full max-w-md flex-col gap-3">
        {waitingFor && (
          <p className="border-4 border-yellow-500 bg-yellow-500/15 p-4 text-xs text-yellow-200">
            {waitingFor} invited you to play. Pick a username to join.
          </p>
        )}
        <NameField onEnter={go} />
        <Button look="main" big disabled={waitingFor !== null && !ready} onClick={go}>
          {waitingFor ? `Join ${waitingFor}` : 'Play'}
        </Button>
        {waitingFor && <Button onClick={() => app.forgetLink()}>Not now</Button>}
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => app.go('settings')}>Settings</Button>
          <SoundButton />
        </div>
        <p className="mt-4 text-[10px] leading-5 text-gray-400">
          Up to 8 players: friends online, 4 on one keyboard, or both together. Players connect straight to each other.
        </p>
      </div>
    </main>
  );
}
