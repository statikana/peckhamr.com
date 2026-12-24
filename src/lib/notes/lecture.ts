/** The course and day a recording is probably from, going by its name and folders. '' when nothing says. */
export function guessLecture(path: string, courses: Record<string, string>): { course: string; date: string } {
	const m = /(20\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?!\d)/.exec(path);
	const words = ` ${path.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
	const course = Object.entries(courses).find(([key, name]) => {
		// "EECS 498 Quantum Photonics": its code, with or without the space, or the course's folder in the vault.
		const code = /^[a-z]+ \d+/.exec(name.toLowerCase())?.[0] ?? '';
		return [key.replace(/[^a-z0-9]+/g, ' '), code, code.replace(' ', '')].some((w) => w && words.includes(` ${w} `));
	});
	return { course: course?.[0] ?? '', date: m ? `${m[1]}-${m[2]}-${m[3]}` : '' };
}
