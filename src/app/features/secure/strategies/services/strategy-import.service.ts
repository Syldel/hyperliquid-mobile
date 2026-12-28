import { inject, Injectable } from '@angular/core';
import { BotService } from '@services/bot.service';
import { firstValueFrom, timeout, type Observable } from 'rxjs';
import { importIssues, judgeImport, needsBotVerdict } from '../domain/strategy-import-check.util';
import {
  parseStrategyTransfer,
  planImport,
  type ImportDecision,
  type RefusedEntry,
} from '../domain/strategy-transfer.util';
import { toExchangeStrategy, type StrategyDocument } from '../models/strategy-document.model';
import { generateStrategyId } from './strategy-library.service';

/** Attente du bot avant de juger sans lui : l'écran n'affiche rien pendant ce temps. */
const BOT_TIMEOUT_MS = 2_000;

/** Une stratégie qui peut entrer, et ce qui lui manque encore si c'est un brouillon. */
export interface ReviewedImport extends ImportDecision {
  draft: string[];
}

/** Ce que l'app a compris d'un texte collé. Rien n'est encore écrit. */
export interface ImportReview {
  decisions: ReviewedImport[];
  refused: RefusedEntry[];
  /** `false` : sans le catalogue du bot, un paramètre oublié n'a pas pu être cherché. */
  parametersChecked: boolean;
}

/**
 * Lit un texte collé et juge chaque stratégie, **sans rien écrire** : l'utilisateur relit d'abord
 * ce qui a été compris (`StrategyImportModalComponent`).
 *
 * Le bot ne sert qu'à deux choses, toutes deux facultatives : son catalogue, pour nommer un
 * paramètre oublié, et son verdict sur un champ ou un indicateur que ce build ne connaît pas —
 * peut-être neuf chez lui. Sans réponse, un tel champ est refusé : le doute ne fait pas entrer une
 * stratégie qui serait lue de travers.
 */
@Injectable({ providedIn: 'root' })
export class StrategyImportService {
  private readonly bot = inject(BotService);

  async read(text: string, existing: readonly StrategyDocument[]): Promise<ImportReview> {
    const { documents, refused } = parseStrategyTransfer(text, generateStrategyId);
    if (documents.length === 0) return { decisions: [], refused, parametersChecked: true };

    const catalogue = await this.answer(this.bot.getExchangeFormMetadata());
    const indicators = catalogue?.indicators ?? null;
    const accepted: { document: StrategyDocument; draft: string[] }[] = [];
    // Un bot muet n'est pas redemandé pour chaque stratégie : deux secondes suffisent.
    let botAnswers = catalogue !== null;

    for (const document of documents) {
      const local = importIssues(document);
      const undecided = needsBotVerdict(local);
      const reply =
        undecided && botAnswers
          ? await this.answer(this.bot.validateStrategy(toExchangeStrategy(document)))
          : null;
      const alone = undecided && reply === null;
      if (alone) botAnswers = false;

      const { refused: reasons, draft } = judgeImport(document, reply?.issues ?? local, indicators);
      if (reasons.length === 0) accepted.push({ document, draft });
      else {
        refused.push({
          title: `“${document.name}”`,
          reasons: alone
            ? [...reasons, 'Judged by this app alone: the bot did not answer.']
            : reasons,
        });
      }
    }

    // `planImport` rend une décision par document, dans le même ordre.
    const decisions = planImport(
      accepted.map((one) => one.document),
      existing,
      generateStrategyId,
    ).map((decision, index) => ({ ...decision, draft: accepted[index]!.draft }));

    return { decisions, refused, parametersChecked: indicators !== null };
  }

  /** La réponse du bot, ou `null` s'il ne répond pas à temps. */
  private async answer<T>(request: Observable<T>): Promise<T | null> {
    try {
      return await firstValueFrom(request.pipe(timeout(BOT_TIMEOUT_MS)));
    } catch {
      return null;
    }
  }
}
