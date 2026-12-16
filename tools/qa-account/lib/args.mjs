import { UsageError, QA_ACCOUNT_NAMES } from './lock.mjs';
import { parseConfigArg } from './config.mjs';

/** [min, max] argument count per command. Key order is the usage line's order. */
export const COMMAND_ARITY = { wipe: [0, 0], seed: [1, 1], status: [0, 0], tier: [1, 2], config: [1, 1] };

/** Commands that act on project-wide docs, not on a QA account: they refuse --account. */
const NO_ACCOUNT = new Set(['config']);

const ACCOUNT_FLAG = `--account <${QA_ACCOUNT_NAMES.join('|')}>`;

const USAGE = {
  wipe: `usage: qa.mjs wipe ${ACCOUNT_FLAG} [--skip-device]`,
  seed: `usage: qa.mjs seed <fixture> ${ACCOUNT_FLAG}`,
  status: `usage: qa.mjs status ${ACCOUNT_FLAG}`,
  tier: `usage: qa.mjs tier <state> [days] ${ACCOUNT_FLAG}`,
  config: 'usage: qa.mjs config <show|delete|X.Y.Z> (no --account)',
};

/** Throw UsageError for an unknown command or a wrong argument count, before anything connects. */
export function checkArgs(cmd, args) {
  const arity = Object.hasOwn(COMMAND_ARITY, cmd ?? '') ? COMMAND_ARITY[cmd] : undefined;
  if (!arity) {
    throw new UsageError(`usage: qa.mjs <${Object.keys(COMMAND_ARITY).join('|')}> [args] ${ACCOUNT_FLAG}`);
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

/**
 * Split argv (command first) into { cmd, account, args }. `--account <name>` is required, once, and may sit
 * anywhere after the command; it always takes the next token as its value. Any other `--` token (including
 * `--account=name`) and any single-dash token other than a negative integer (e.g. `-1`) is refused rather
 * than passed through as a positional arg. Throws UsageError before anything connects.
 */
export function parseArgv(argv) {
  const [cmd, ...rest] = argv;
  // An unknown command gets the command list first, whatever else is on the line.
  if (!Object.hasOwn(COMMAND_ARITY, cmd ?? '')) checkArgs(cmd, []);
  let account;
  let skipDevice = false;
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok === '--account' && NO_ACCOUNT.has(cmd)) {
      throw new UsageError(`${cmd} is project-wide and takes no --account; ${USAGE[cmd]}`);
    } else if (tok === '--account') {
      if (account !== undefined) throw new UsageError(`--account given twice; ${USAGE[cmd]}`);
      if (i + 1 >= rest.length) throw new UsageError(`--account needs a value; ${USAGE[cmd]}`);
      account = rest[++i];
    } else if (tok === '--skip-device' && cmd === 'wipe') {
      // The capture device is not the emulator (e.g. a signed-out iPhone): skip the adb steps.
      skipDevice = true;
    } else if (tok.startsWith('--') || /^-(?!\d+$)/.test(tok)) {
      throw new UsageError(`unknown option "${tok}"; ${USAGE[cmd]}`);
    } else {
      args.push(tok);
    }
  }
  if (NO_ACCOUNT.has(cmd)) {
    checkArgs(cmd, args);
    parseConfigArg(args[0]);
    return { cmd, account: undefined, args, skipDevice };
  }
  if (account === undefined) throw new UsageError(`missing --account; ${USAGE[cmd]}`);
  // An array lookup, so prototype keys (toString, __proto__) can never match.
  if (!QA_ACCOUNT_NAMES.includes(account)) {
    throw new UsageError(`unknown account "${account}"; expected ${QA_ACCOUNT_NAMES.join('|')}`);
  }
  checkArgs(cmd, args);
  return { cmd, account, args, skipDevice };
}
