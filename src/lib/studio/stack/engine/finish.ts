/**
 * The last step that nobody sees: saving the file. It's there when no Convert says how, or when something
 * comes after the last one. So what's shown at the end is always the file as it will be.
 */
import { isQuiet, startValues } from '../action.ts';
import { byId } from '../actions/index.ts';
import type { SaveAs } from '../formats.ts';
import type { Step } from '../stack.ts';

export function finished(steps: Step[], own: SaveAs): Step[] {
	const on = steps.filter((s) => s.on);
	const last = on.findLast((s) => byId.get(s.do)?.saves);
	const more = last ? on.slice(on.indexOf(last) + 1).some((s) => !isQuiet(byId.get(s.do), s.values)) : true;
	if (!more) return steps;
	const convert = byId.get('convert')!;
	return [...steps, { id: 'own', do: 'convert', on: true, values: last?.values ?? { ...startValues(convert), to: own.to, quality: own.quality } }];
}

/** What's done to the file itself, where nothing changed in the picture. */
export const onFile = (steps: Step[]) => steps.filter((s) => s.on).flatMap((s) => byId.get(s.do)?.file ?? []);

/** Whether these steps leave the file as it came. Then it needs no work. */
export const untouched = (steps: Step[]) => steps.every((s) => !s.on || (isQuiet(byId.get(s.do), s.values) && !byId.get(s.do)?.saves));
