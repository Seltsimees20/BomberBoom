import { app } from '../app/app';
import { useStore } from '../app/store';
import { Button } from './parts';
import { useWindowScale } from './screen';

export function Popups() {
  const { invites, toasts, joining } = useStore(app.state);
  const transform = `scale(${useWindowScale()})`;
  return (
    <>
      {joining && (
        <div data-layer className="fixed inset-0 z-40 grid place-items-center bg-black/75 p-6">
          <div className="grid max-w-md gap-6 border-4 border-yellow-500 bg-gray-900 p-6 text-center" style={{ transform }}>
            <p className="text-base leading-8">Connecting to {joining}...</p>
            <Button onClick={() => app.cancelJoin()}>Cancel</Button>
          </div>
        </div>
      )}
      <div
        className="fixed top-4 right-4 z-50 grid w-80 max-w-[calc(100vw-2rem)] origin-top-right gap-3"
        style={{ transform }}
        aria-live="assertive"
      >
        {invites.map((invite) => (
          <div key={invite.id} data-layer role="alertdialog" aria-label="Game invite" className="border-4 border-yellow-500 bg-gray-900 p-4">
            <p className="text-xs leading-6">
              <span className="text-yellow-300">{invite.from}</span> invites you
              {invite.host.toLowerCase() === invite.from.toLowerCase() ? ' to play.' : ` to ${invite.host}'s game.`}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Button look="go" onClick={() => app.answerInvite(invite, true)}>
                Join
              </Button>
              <Button onClick={() => app.answerInvite(invite, false)}>No</Button>
            </div>
          </div>
        ))}
      </div>
      <div
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 grid origin-bottom justify-items-center gap-2"
        style={{ transform }}
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <p
            key={toast.id}
            className={`max-w-xl border-4 bg-gray-950 px-4 py-3 text-center text-xs leading-6 ${toast.bad ? 'border-red-600 text-red-200' : 'border-gray-600 text-white'}`}
          >
            {toast.text}
          </p>
        ))}
      </div>
    </>
  );
}
