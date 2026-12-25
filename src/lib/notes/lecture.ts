const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Subject and number of "EECS 498 Quantum Photonics", "eecs370" or "math_217". */
const codeOf = (s: string) => /^([a-z]{2,8}) ?(\d{3})(?!\d)/.exec(plain(s));

/**
 * The course and day a recording or file is probably from, going by its name and folders. '' when
 * nothing says. `courses`: the vault's folders, and what each is called ("EECS 498 Quantum Photonics").
 */
export function guessLecture(path: string, courses: Record<string, string>): { course: string; date: string } {
	const day = /(20\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])(?!\d)/.exec(path);
	const words = ` ${plain(path)} `;
	const named = [...words.matchAll(/ ([a-z]{2,8}) ?(\d{3})(?= )/g)];
	const all = Object.entries(courses).map(([key, name]) => ({ key, code: codeOf(name) ?? codeOf(key) }));
	const course =
		all.find((c) => named.some((n) => n[1] === c.code?.[1] && n[2] === c.code[2])) ??
		// By the vault's folder, like "physics". But PHYSICS 241 is another course than PHYSICS 240.
		all.find((c) => words.includes(` ${plain(c.key)} `) && !named.some((n) => n[1] === c.code?.[1]));
	return { course: course?.key ?? '', date: day ? `${day[1]}-${day[2]}-${day[3]}` : '' };
}
