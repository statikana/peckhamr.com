/** Mirrors the picture. Nothing is lost. */
import { choice, pictureAction } from '../action.ts';
import { mirror } from '../pixels/turn.ts';

export const flip = pictureAction({
	id: 'flip',
	name: 'Flip',
	group: 'Shape',
	icon: 'M12 3v18M9 7 3.5 17H9zM15 7l5.5 10H15z',
	words: 'mirror reverse horizontal vertical selfie upside down',
	values: { how: choice('Direction', 'sideways', { sideways: 'Left to right', 'upside down': 'Upside down' }) },
	says: (v) => (v.how === 'sideways' ? 'Flip left to right' : 'Flip upside down'),
	run(p, v) {
		mirror(p, v.how);
		return p;
	}
});
