/**
 * What's on the front page, and what each thing's own page (/work/<id>) says before Ryan writes more.
 * The rest of a page, and the posts about a thing, are Markdown files in Cosmo's Blog folder: they
 * name the thing by its `id` (src/lib/blog/post.ts), so an id stays once something is written about it.
 */
export interface Link {
	label: string;
	href: string;
}

export interface Thing {
	id: string;
	name: string;
	/** "2025 to now", for the list. */
	when?: string;
	/** One sentence, for a tile. */
	line?: string;
	about: string;
	links?: Link[];
}

export const profile = {
	name: 'Ryan Peckham',
	intro: 'I study computer engineering at the University of Michigan. I like making software, working with hardware, and figuring out how things work.',
	links: [
		// Cloudflare forwards it: `npx wrangler email routing rules list peckhamr.com` says where to.
		{ label: 'Email', href: 'mailto:ryan@peckhamr.com' },
		{ label: 'Résumé', href: '/resume' },
		{ label: 'GitHub', href: 'https://github.com/statikana' },
		{ label: 'LinkedIn', href: 'https://www.linkedin.com/in/peckhamr/' },
		{ label: 'Instagram', href: 'https://www.instagram.com/that.ryguy/' }
	] satisfies Link[]
};

/** The tiles. */
export const projects: Thing[] = [
	{
		id: 'm-ast',
		name: 'M-AST drone',
		when: '2026 to now',
		line: "A student team's drone. I work on its software and the team's website.",
		about: "M-AST is the Michigan Autonomous Security Team, a student team at the University of Michigan that's building an autonomous drone. I lead the software side. Our code runs on a Raspberry Pi on the drone, and handles the GPS, gyroscope and barometer, networking and the system it all runs on. I also made the team's website, so members can post announcements, photos and roster changes without touching its code.",
		links: [
			{ label: 'flymast.com', href: 'https://flymast.com' },
			{ label: 'Flight code', href: 'https://github.com/Michigan-AST/Flight_Stack' },
			{ label: 'Website code', href: 'https://github.com/Michigan-AST/flymast.com' }
		]
	},
	{
		id: 'magic',
		name: 'Commander Arena',
		line: "A site for playing Magic: The Gathering. Some cards still don't work by themselves.",
		about: "You import a deck, make a table and send friends the code. The rules engine is written in Rust and works from the text on the cards. When it can't handle a card, the table shows what the card says and you do it by hand.",
		links: [
			{ label: 'Open it', href: '/magic' },
			{ label: 'Rules engine code', href: 'https://github.com/statikana/magic-engine' }
		]
	},
	{
		id: 'pytenno',
		name: 'PyTenno',
		line: "A Python library for Warframe's market data.",
		about: 'Warframe is a video game where players trade items, and this library gets the live prices and orders from its market. It was the first package I published on PyPI.',
		links: [
			{ label: 'Docs', href: 'https://pytenno.readthedocs.io/en/latest/index.html' },
			{ label: 'PyPI', href: 'https://pypi.org/project/pytenno/' },
			{ label: 'Code', href: 'https://github.com/statikana/PyTenno' }
		]
	},
	{
		id: 'dlm',
		name: 'dlm',
		line: 'A file downloader that fetches a file in several pieces at once.',
		about: 'It splits a large file into pieces, downloads several of them at the same time on different threads, and puts them back together on disk.',
		links: [{ label: 'Code', href: 'https://github.com/statikana/dlm' }]
	},
	{
		id: 'cosmo',
		name: 'Cosmo',
		line: 'Where I keep my files and move them between devices.',
		about: 'It started as a small file server in Python. Now it is part of this website, and keeps everything in ordinary folders on a computer at home. The posts on this site live there too.',
		links: [
			{ label: 'The Python version', href: 'https://github.com/statikana/cosmo' },
			{ label: 'Code of this site', href: 'https://github.com/statikana/peckhamr.com' }
		]
	},
	{
		id: 'website',
		name: 'This website',
		line: 'Also has a course planner and a few tools.',
		about: 'I made it with Svelte and TypeScript. It runs on a computer at home, along with a course planner for Michigan, a LaTeX editor and tools for photos, audio and video.',
		links: [{ label: 'Code', href: 'https://github.com/statikana/peckhamr.com' }]
	}
];

/** The list under the tiles, newest first. */
export const past: Thing[] = [
	{
		id: 'michigan-hackers',
		name: 'Machine learning with Michigan Hackers',
		when: '2025 to now',
		about: 'A student group at the University of Michigan. We go through the basics of machine learning together, with regular lectures and things to try.'
	},
	{
		id: 'ace-hardware',
		name: 'Repairs and assembly at Ace Hardware',
		when: '2026',
		about: 'I repaired and assembled equipment over the summer, and worked out what was wrong with it.'
	},
	{
		id: 'chick-fil-a',
		name: 'Crew member at Chick-fil-A',
		when: '2025 to 2026',
		about: 'I worked with guests, on desserts and in the drive-thru.'
	},
	{
		id: 'solar-panel',
		name: 'Built a solar panel that follows the sun',
		when: '2025',
		about: 'Our project for Engineering 100, in a team of five. A Raspberry Pi turns the panel toward the sun. We researched, designed and built it, then presented it to the engineering faculty.'
	},
	{
		id: 'computers-for-haiti',
		name: 'Fixed donated computers for Haiti',
		when: '2024 to 2025',
		about: 'I volunteered with the Cultural, Technological, and Environmental Exchange Club. Every week we repaired donated desktop computers and got them ready to ship to Haiti.'
	},
	{
		id: 'wobot',
		name: 'Programmed robots for FIRST Team 141',
		when: '2023 to 2024',
		about: 'Team 141 is WOBOT, from West Ottawa High School. I was on the programming sub-team and wrote control software for our competition robot. We were District Champions.'
	},
	{
		id: 'target',
		name: 'Team lead at Target',
		when: '2022 to 2024',
		about: 'I started as a team member and later led a team. I trained people, checked inventory and ran the department day to day.'
	}
];

export const things: Thing[] = [...projects, ...past];
export const thing = (id: string): Thing | undefined => things.find((t) => t.id === id);
