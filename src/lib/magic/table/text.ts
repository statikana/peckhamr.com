/** Engine text as shown to players: rule numbers and internal prefixes dropped. */
export function plain(text: string | null | undefined): string {
	return (text ?? '')
		.replace(/^Strict Rules Violation:\s*/i, '')
		.replace(/\s*[([](?:CR|MTR)\s[^)\]]*[)\]]/g, '')
		.replace(/ \(AI Bot\)/g, '')
		.replace(/\b(pay|paid) Pay\b/g, '$1')
		.replace(/\s*—\s*/g, ': ')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

/** The part of a card's name people say out loud. */
export function shortName(name: string): string {
	return name.split(/,| \/\/ /)[0];
}

/** A player's name without the "(AI Bot)" tag, which only eats space on the table. */
export function personName(name: string): string {
	return name.replace(/ \(AI Bot\)$/, '');
}
