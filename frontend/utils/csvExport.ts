import { GameService } from '@/services/gameService';
import type { SavedPlayer } from '@/services/savedPlayersService';
import type { Game } from '@/types/game';
import { compareGames, resolveGameCurrency, round2 } from '@/utils/tableStats';

export const CSV_HEADER = 'Date,Game,Currency,Player,Saved player,Buy-ins,Cash-outs,Net';

const BOM = '\uFEFF';
const EOL = '\r\n';
const FORMULA_START = /^[=+\-@\t\r]/;

/** A text cell: formula-guarded with a leading `'`, then RFC 4180 quoted if needed. */
export function csvText(value: string): string {
  const guarded = FORMULA_START.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

/** Completed games, oldest first. */
export function completedGames(games: Game[]): Game[] {
  return games.filter((g) => g.status === 'completed').sort(compareGames);
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

function localDate(value: Date | string | number): string {
  const d = new Date(value as Date);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function csvFileName(now: Date): string {
  return `cashcage-${localDate(now)}.csv`;
}

export function buildGamesCsv(
  games: Game[],
  savedPlayers: SavedPlayer[],
  accountCurrency: string,
): string {
  const savedNames = new Map(savedPlayers.map((s) => [s.id, s.name]));
  const rows: string[] = [CSV_HEADER];

  for (const game of completedGames(games)) {
    const balances = new Map(
      GameService.calculateBalances(game).map((b) => [b.playerId, b]),
    );
    const date = localDate(game.date);
    const gameName = csvText(game.name ?? '');
    const currency = resolveGameCurrency(game, accountCurrency);

    for (const player of game.players) {
      const b = balances.get(player.id);
      const buyins = round2(b?.totalBuyins ?? 0);
      const cashouts = round2(b?.totalCashouts ?? 0);
      const net = round2(cashouts - buyins);
      const savedName = player.savedPlayerId
        ? savedNames.get(player.savedPlayerId) ?? ''
        : '';
      rows.push(
        [
          date,
          gameName,
          currency,
          csvText(player.name),
          csvText(savedName),
          buyins,
          cashouts,
          net,
        ].join(','),
      );
    }
  }

  return BOM + rows.join(EOL) + EOL;
}

export type ExportOutcome = 'paywall' | 'loading' | 'empty' | 'shared' | 'failed';

export interface ExportDeps {
  isPro: boolean;
  gamesLoading: boolean;
  remoteSettled: boolean;
  currencyReady: boolean;
  games: Game[];
  accountCurrency: string;
  getSaved: () => Promise<SavedPlayer[]>;
  share: (fileName: string, contents: string) => Promise<void>;
  now: () => Date;
  log: (err: unknown) => void;
}

/** Pro-only CSV export. The Pro check comes first, then the load gates. */
export async function performExport(deps: ExportDeps): Promise<ExportOutcome> {
  if (!deps.isPro) return 'paywall';
  if (deps.gamesLoading || !deps.remoteSettled || !deps.currencyReady) return 'loading';
  if (completedGames(deps.games).length === 0) return 'empty';
  try {
    const saved = await deps.getSaved();
    const csv = buildGamesCsv(deps.games, saved, deps.accountCurrency);
    await deps.share(csvFileName(deps.now()), csv);
    return 'shared';
  } catch (err) {
    deps.log(err);
    return 'failed';
  }
}

export const EXPORT_PAYWALL_MESSAGE =
  'Exporting your games to a spreadsheet is a Pro feature. Upgrade to export every game.';

/** Alert copy for an export outcome; null when no alert is needed. */
export function exportOutcomeAlert(
  outcome: ExportOutcome,
): { title: string; message: string } | null {
  switch (outcome) {
    case 'loading':
      return {
        title: 'Games still loading',
        message: 'Try again in a moment, once your games finish loading.',
      };
    case 'empty':
      return { title: 'Nothing to export', message: 'No completed games to export.' };
    case 'failed':
      return {
        title: 'Export failed',
        message: 'The file could not be created or shared. Please try again.',
      };
    default:
      return null;
  }
}
