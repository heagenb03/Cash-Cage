import { UsageError } from './lock.mjs';

/** [min, max] argument count per command. Key order is the usage line's order. */
export const COMMAND_ARITY = { wipe: [0, 0], seed: [1, 1], status: [0, 0], tier: [1, 2] };

const USAGE = {
  wipe: 'usage: qa.mjs wipe',
  seed: 'usage: qa.mjs seed <fixture>',
  status: 'usage: qa.mjs status',
  tier: 'usage: qa.mjs tier <state> [days]',
};

/** Throw UsageError for an unknown command or a wrong argument count, before anything connects. */
export function checkArgs(cmd, args) {
  const arity = Object.hasOwn(COMMAND_ARITY, cmd ?? '') ? COMMAND_ARITY[cmd] : undefined;
  if (!arity) {
    throw new UsageError(`usage: qa.mjs <${Object.keys(COMMAND_ARITY).join('|')}> [args]`);
  }
  const [min, max] = arity;
  if (args.length < min || args.length > max) {
    throw new UsageError(`${USAGE[cmd]} (got ${args.length} argument${args.length === 1 ? '' : 's'})`);
  }
  // tierFields ignores days for every other state, so `tier free 30` would silently write plain free.
  if (cmd === 'tier' && args.length === 2 && args[0] !== 'trial') {
    throw new UsageError(`only tier trial takes days; got "tier ${args.join(' ')}"`);
  }
}
