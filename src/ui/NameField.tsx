import { app } from '../app/app';
import { useStore } from '../app/store';
import { useIsOnline } from '../app/webapp';
import { NAME_MAX, NAME_MIN, type NameState } from '../net/mailbox';

const STATUS: Record<NameState, { text: string; tone: string; edge: string }> = {
  empty: {
    text: 'Pick one to play online. Friends invite you by it.',
    tone: 'text-gray-400',
    edge: 'border-gray-600',
  },
  invalid: { text: `Use ${NAME_MIN} to ${NAME_MAX} letters or numbers.`, tone: 'text-gray-400', edge: 'border-gray-600' },
  checking: { text: 'Checking...', tone: 'text-gray-300', edge: 'border-gray-500' },
  mine: { text: 'Free, and now yours. Friends can invite you.', tone: 'text-green-400', edge: 'border-green-500' },
  taken: { text: 'Taken. Someone is using it right now.', tone: 'text-red-400', edge: 'border-red-500' },
  offline: {
    text: 'The name service does not answer. Trying again. You can still play on this computer.',
    tone: 'text-orange-300',
    edge: 'border-orange-400',
  },
};

const NO_INTERNET: (typeof STATUS)[NameState] = {
  text: 'No internet right now, and only online games need a name. You can still play on this computer.',
  tone: 'text-orange-300',
  edge: 'border-orange-400',
};

/** Shows while you type whether the name is free. Enter does the same as the button below it. */
export function NameField({ onEnter }: { onEnter: () => void }) {
  const { name, nameState } = useStore(app.state);
  const isOnline = useIsOnline();
  const { text, tone, edge } = isOnline || nameState === 'mine' ? STATUS[nameState] : NO_INTERNET;
  return (
    <div className="w-full">
      <label htmlFor="username" className="mb-2 block text-xs text-gray-200">
        Username
      </label>
      <input
        id="username"
        type="text"
        value={name}
        maxLength={NAME_MAX + 4}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby="username-status"
        aria-invalid={nameState === 'taken'}
        onChange={(e) => app.typeName(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onEnter()}
        className={`w-full border-4 bg-gray-950 px-4 py-3 text-base text-white ${edge}`}
      />
      <p id="username-status" role="status" className={`mt-2 min-h-[3.5em] text-xs ${tone}`}>
        {text}
      </p>
    </div>
  );
}
