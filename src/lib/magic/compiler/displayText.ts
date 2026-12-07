import type { ScryfallCard } from '../types.ts';

/** Printed oracle text for display-only UI (avoids importing the full card compiler on the lobby shell). */
export function cardPrintedOracleText(card: ScryfallCard): string {
	return card.oracleText || '';
}
