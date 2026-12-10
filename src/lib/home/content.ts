/**
 * Homepage content (rendered by src/lib/home/bloom/layouts/Classic.svelte).
 * Edit text here rather than in the layout.
 *
 * `descHtml` fields are trusted, author-written HTML (inline links only).
 */

export interface Link {
	label: string;
	href: string;
	external?: boolean;
}

export interface Experience {
	start: string;
	end: string;
	role: string;
	org: string;
	tag: string;
	desc: string;
}

export interface Project {
	name: string;
	short: string;
	stack: string[];
	descHtml: string;
	links: Link[];
	featured?: boolean;
}

export interface Job {
	start: string;
	end: string;
	role: string;
	company: string;
	desc: string;
}

export const profile = {
	name: 'Ryan Peckham',
	first: 'Ryan',
	last: 'Peckham',
	title: 'Computer Engineering Student',
	school: 'University of Michigan',
	location: 'Ann Arbor, MI',
	coords: { lat: '42.2808° N', lon: '83.7430° W' },
	current: 'Chief Software Engineer, Michigan Autonomous Security Team',
	headline: 'I build software, work with hardware, and like figuring out how things work end to end.',
	bio: 'Currently leading software for a student-built autonomous drone team, with a background in robotics and machine learning.',
	email: 'peckhamr@umich.edu',
	resume: '/resume'
};

export const socials: Link[] = [
	{ label: 'LinkedIn', href: 'https://www.linkedin.com/in/peckhamr/', external: true },
	{ label: 'GitHub', href: 'https://github.com/statikana', external: true },
	{ label: 'Instagram', href: 'https://www.instagram.com/that.ryguy/', external: true }
];

export const socialHandles: Record<string, string> = {
	LinkedIn: 'linkedin.com/in/peckhamr',
	GitHub: 'github.com/statikana',
	Instagram: '@that.ryguy'
};

// Mirrors "Technical Skills" in static/ryan_peckham_resume.tex.
export const skills = [
	'C/C++',
	'Python',
	'Rust',
	'ROS 2',
	'OpenCV',
	'PID Control',
	'SITL/HITL Simulation',
	'IMU & GPS',
	'Linux',
	'Docker',
	'Raspberry Pi',
	'Multithreading',
	'SQL',
	'CNC Machining',
	'Soldering',
	'JavaScript'
];

export const experience: Experience[] = [
	{
		start: 'Jan 2026',
		end: 'Present',
		role: 'Chief Software Engineer',
		org: 'Michigan Autonomous Security Team, University of Michigan',
		tag: 'Autonomous Drone Team',
		desc: 'Leading a team of engineers building the software for a prototype autonomous drone, including sensor integration (GPS, gyroscope, barometer), system architecture, and code review.'
	},
	{
		start: 'Nov 2025',
		end: 'Present',
		role: 'Machine Learning Team Member',
		org: 'Michigan Hackers, University of Michigan',
		tag: 'Student Organization',
		desc: 'Studying and applying core machine learning concepts with a group of peers through regular lectures and hands-on practice.'
	},
	{
		start: 'Aug 2025',
		end: 'Dec 2025',
		role: 'Engineering 100 Team Project',
		org: 'University of Michigan',
		tag: 'Engineering Project',
		desc: 'As part of a 5-person team, researched, designed, and built a sun-tracking solar panel powered by a Raspberry Pi, then presented our process and results to engineering faculty.'
	},
	{
		start: 'Sep 2024',
		end: 'Apr 2025',
		role: 'Volunteer Computer Technician',
		org: 'Cultural, Technological, and Environmental Exchange Club',
		tag: 'Community Volunteering',
		desc: 'Repaired donated desktop computers each week and prepared them for shipment to communities in need in Haiti.'
	},
	{
		start: 'Aug 2023',
		end: 'Oct 2024',
		role: 'Programming Sub-team',
		org: 'FIRST Robotics Team 141 "WOBOT", West Ottawa High School',
		tag: 'Robotics Competition',
		desc: 'Wrote control software for our competition robot. Our team won District Champions, along with awards for Engineering Inspiration, Sustainability, and Entrepreneurship.'
	}
];

export const projects: Project[] = [
	{
		name: 'M-AST Flight Stack & flymast.com',
		short: 'Drone Team',
		stack: ['Python', 'Linux', 'Raspberry Pi', 'Web'],
		descHtml:
			"Onboard flight and sensor software for our student team's autonomous quadcopter: real-time GPS, gyroscope, and barometer data, plus networking and OS tasks on an onboard Raspberry Pi. I also built the team's public site, <a href=\"https://flymast.com\" target=\"_blank\" rel=\"noopener\">flymast.com</a>, from reusable components so members can post announcements, photos, and roster updates without touching core code.",
		links: [
			{ label: 'Flight Stack Code', href: 'https://github.com/Michigan-AST/Flight_Stack', external: true },
			{ label: 'flymast.com', href: 'https://flymast.com', external: true },
			{ label: 'Site Code', href: 'https://github.com/Michigan-AST/flymast.com', external: true }
		],
		featured: true
	},
	{
		name: 'MTG Commander Arena',
		short: 'Commander Arena',
		stack: ['Svelte 5', 'Cloudflare D1', 'Rules Engine'],
		descHtml:
			'A live, strictly rules-enforced Magic: The Gathering Commander service with OAuth accounts, Scryfall deck importing, private invite-code lobbies, configurable host rules, VFX, and live chat.',
		links: [{ label: 'Launch Arena', href: '/magic' }],
		featured: true
	},
	{
		name: 'Multi-Threaded File Downloader',
		short: 'dlm',
		stack: ['Parallel Programming', 'Systems'],
		descHtml:
			'A tool that downloads large files significantly faster than a standard browser download by splitting the file into pieces, downloading multiple pieces at the same time in parallel, and safely stitching them together on disk.',
		links: [{ label: 'View Code', href: 'https://github.com/statikana/dlm', external: true }]
	},
	{
		name: 'Cosmo',
		short: 'Personal Cloud',
		stack: ['Python', 'Web Server', 'Self-Hosted'],
		descHtml:
			'A lightweight, self-hosted file server and web app for uploading and sharing files across devices, built to safely handle multiple uploads happening at the same time.',
		links: [{ label: 'View Code', href: 'https://github.com/statikana/cosmo', external: true }]
	},
	{
		name: 'PyTenno',
		short: 'Python Library',
		stack: ['Python', 'Open Source', 'PyPI'],
		descHtml:
			'An open-source library that lets Python developers easily fetch live marketplace data for the video game <a href="https://www.warframe.com/game/about" target="_blank" rel="noopener">Warframe</a>. My first package published on <a href="https://pypi.org/project/pytenno/" target="_blank" rel="noopener">PyPI</a>, complete with user documentation.',
		links: [
			{ label: 'Docs', href: 'https://pytenno.readthedocs.io/en/latest/index.html', external: true },
			{ label: 'View Code', href: 'https://github.com/statikana/PyTenno', external: true }
		]
	},
	{
		name: 'peckhamr.com',
		short: 'This Website',
		stack: ['Svelte', 'Cloudflare Workers', 'TypeScript'],
		descHtml:
			'Designed and built from scratch with <a href="https://svelte.dev/" target="_blank" rel="noopener">Svelte</a>: this site, plus a notes vault, a personal cloud drive, media tools, a course planner, and the Commander Arena.',
		links: [{ label: 'View Code', href: 'https://github.com/statikana/peckhamr.com', external: true }]
	}
];

export const jobs: Job[] = [
	{
		start: 'May 2026',
		end: 'Aug 2026',
		role: 'Assembly & Repair Technician',
		company: 'Ace Hardware',
		desc: 'Completed equipment repairs and assemblies, diagnosing and resolving technical hardware issues independently. Received consistently positive feedback from customers and management for reliability and quality of work.'
	},
	{
		start: 'Jun 2025',
		end: 'Jan 2026',
		role: 'Crew Member',
		company: 'Chick-fil-A',
		desc: "Crew member at Michigan's highest-volume Chick-fil-A location, managing guest service, desserts, and drive-thru operations with fast, friendly customer interactions."
	},
	{
		start: 'Nov 2022',
		end: 'Aug 2024',
		role: 'Team Lead',
		company: 'Target',
		desc: 'Promoted from team member to team lead. Trained and supervised team members on customer service and operations, managed inventory auditing, and ran daily department operations.'
	}
];

export function dateRange(item: { start: string; end: string }): string {
	return `${item.start} — ${item.end}`;
}
