/** A line of the log as a sentence: who, and what they did. */
import type { Entry } from '../server/platform/activity';

/** "a, b and 4 more". The rest is counted only where every time is a new thing. */
function list(e: Entry): string {
	const more = e.n - e.details.length;
	return e.details.join(', ') + (more > 0 && e.details.length >= 8 ? ` and ${more} more` : '');
}
const times = (e: Entry) => (e.n > 1 ? ` ${e.n} times` : '');

export function sentence(e: Entry): { who: string; did: string } {
	const what = list(e);
	switch (e.what) {
		case 'signin':
			return { who: e.subject, did: `signed in with ${what || 'a saved sign-in'}` };
		case 'signin_failed':
			return { who: '', did: `A sign-in didn't work${what ? ` (${what})` : ''}` };
		case 'keys':
		case 'gpu':
		case 'notes':
			return { who: e.subject, did: what };
		case 'deleted':
			return { who: e.subject, did: `deleted for good: ${what}` };
		case 'token':
			return { who: e.subject, did: '(a token) was used' };
		case 'link_open':
			return { who: e.subject, did: '(a link) was opened' };
		case 'link_get':
			return { who: e.subject, did: `(a link) gave out ${what}` };
		case 'link_put':
			return { who: e.subject, did: `(a link) took in ${what}` };
		case 'link_change':
			return { who: e.subject, did: `(a link) was used: ${what}` };
		case 'rig_open':
			return { who: e.subject, did: `looked at the rig's disks: ${what}` };
		case 'rig_refused':
			return { who: e.subject, did: `was kept off the rig's disks${times(e)}: ${what}` };
		case 'rig_outside':
			return { who: e.subject, did: `turned outside access to the rig's disks ${what}` };
		case 'problem':
			return { who: `${e.subject}.`, did: what };
		case 'fixed':
			return { who: `${e.subject}:`, did: `over ${what}` };
		case 'version':
			return { who: '', did: `Version ${e.subject.slice(0, 7)} of the site went live` };
	}
}
