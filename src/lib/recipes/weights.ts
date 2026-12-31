/**
 * What a cup of something weighs, in grams: how cups become an amount for the scale, and back.
 *
 * The numbers come from two lists:
 * - King Arthur Baking's ingredient weight chart, for what's baked with
 *   (kingarthurbaking.com/learn/ingredient-weight-chart)
 * - the portion weights in USDA FoodData Central, SR Legacy, for the rest, and for liquids: King Arthur counts
 *   eight ounces for a cup of nearly any of them (fdc.nal.usda.gov/download-datasets)
 *
 * What isn't here, or where the two disagree by a lot, stays in cups, spoons or milliliters: no weight is made up.
 * How a cup is filled changes it by a tenth anyway.
 */

/**
 * scoop: flour, sugar, rice: in cups, or on the scale.
 * whole: bought by the pound or the block, and cut up at home. In cups only once it's cut.
 * pour: goes in a measuring jug, so its amounts are in milliliters.
 * spoon: a kitchen scale doesn't weigh this little well, so a small amount stays in spoons.
 */
export type Kind = 'scoop' | 'whole' | 'pour' | 'spoon';

export interface Weight {
	/** Grams in a US cup, or 0 if it isn't known. */
	cup: number;
	kind: Kind;
	/** What it was found as: "brown sugar". */
	name: string;
}

// A name covers everything that ends with it, so "flour" is all-purpose and bread flour too. The longest one wins.
const SCOOP: Record<string, number> = {
	// Flour and starch
	flour: 120,
	'whole wheat flour, wholewheat flour, wholemeal flour, self-rising flour, self-raising flour': 113,
	'whole wheat pastry flour, graham flour, almond flour, ground almonds': 96,
	'pastry flour, rye flour, pumpernickel flour': 106,
	'spelt flour': 99,
	'semolina, semolina flour, polenta, coarse cornmeal': 163,
	'almond meal, barley flour, chickpea flour, gram flour, besan': 85,
	'coconut flour, brown rice flour': 128,
	'rice flour': 142,
	'glutinous rice flour, sweet rice flour, mochiko, buckwheat flour': 120,
	'oat flour': 92,
	'quinoa flour': 110,
	'sorghum flour': 138,
	'teff flour': 135,
	'soy flour': 140,
	'hazelnut flour, ground hazelnuts': 89,
	'cornstarch, corn starch, cornflour, arrowroot, arrowroot powder, arrowroot starch, arrowroot flour': 128,
	'potato starch': 152,
	'potato flour': 184,
	'tapioca starch, tapioca flour': 113,
	cornmeal: 156,
	'whole grain cornmeal, stone-ground cornmeal': 138,
	'masa harina, masa': 93,
	'vital wheat gluten': 144,

	// Grains and crumbs
	'oats, oatmeal': 89,
	'steel-cut oats, pinhead oats': 140,
	'oat bran': 106,
	'wheat bran': 64,
	'wheat germ': 112,
	rice: 185,
	'arborio, arborio rice, carnaroli rice, risotto rice, sushi rice, short-grain rice, pudding rice': 200,
	'wild rice': 160,
	'cooked rice, leftover rice, steamed rice': 158,
	quinoa: 170,
	'cooked quinoa': 185,
	'barley, pearl barley, millet': 200,
	'farro, spelt': 174,
	'bulgur, bulgur wheat': 140,
	couscous: 173,
	'buckwheat groats, kasha': 164,
	'grits, corn grits': 156,
	'breadcrumbs, bread crumbs': 112,
	'fresh breadcrumbs, fresh bread crumbs, soft breadcrumbs, soft bread crumbs': 84,
	'panko, panko breadcrumbs, panko bread crumbs': 50,
	'graham cracker crumbs, digestive biscuit crumbs': 100,
	'cookie crumbs, wafer crumbs': 85,
	granola: 113,
	'puffed rice, rice cereal, rice krispies, cornflakes, corn flakes': 28,

	// Beans: dried only where it says so
	'lentils, dried lentils': 192,
	'cooked lentils': 198,
	'dried beans, dried black beans, dried pinto beans': 194,
	'dried kidney beans, dried great northern beans': 184,
	'dried white beans, dried cannellini beans, dried navy beans': 202,
	'dried chickpeas, dried garbanzo beans': 200,
	'black beans, pinto beans': 172,
	'kidney beans, white beans, cannellini beans, great northern beans, navy beans': 178,
	'chickpeas, garbanzo beans, garbanzos': 164,

	// Sugar and what's sweet
	sugar: 198,
	'superfine sugar, caster sugar, castor sugar': 190,
	'brown sugar, muscovado sugar, muscovado': 213,
	"powdered sugar, confectioners' sugar, icing sugar": 113,
	"sifted powdered sugar, sifted confectioners' sugar, sifted icing sugar": 100,
	'turbinado sugar, raw sugar': 180,
	'demerara sugar, demerara': 220,
	'coconut sugar': 154,
	'maple sugar': 156,
	'sparkling sugar, sanding sugar': 228,
	'honey, agave, agave nectar, agave syrup': 339,
	'maple syrup': 315,
	'corn syrup, golden syrup': 328,
	'molasses, treacle': 337,
	'condensed milk, dulce de leche': 306,
	'jam, preserves, marmalade, jelly': 320,
	'lemon curd': 226,
	'nutella, hazelnut spread': 298,
	'chocolate chips, chocolate chunks, chocolate morsels, butterscotch chips, peanut butter chips': 170,
	'cocoa, cocoa powder, cacao powder': 84,
	'cacao nibs, cocoa nibs': 120,
	'toffee bits': 156,
	'mini marshmallows, miniature marshmallows': 43,
	'marshmallow fluff, marshmallow creme': 128,
	'malted milk powder': 140,

	// Fat and dairy
	'butter, margarine': 227,
	shortening: 184,
	'lard, bacon fat, bacon grease, duck fat, tallow': 205,
	'coconut oil': 218,
	'yogurt, yoghurt': 245,
	'sour cream, soured cream, creme fraiche': 230,
	'ricotta, ricotta cheese': 246,
	'cottage cheese': 226,
	'whipped cream': 120,
	'ice cream': 132,
	'milk powder, powdered milk, dry milk, dried milk': 112,
	'buttermilk powder, powdered buttermilk': 120,
	'eggs, egg whites, egg yolks': 243,

	// Nuts, seeds, dried fruit
	almonds: 143,
	'sliced almonds, flaked almonds': 86,
	'slivered almonds': 114,
	'walnuts, pecans, chopped nuts': 113,
	'walnut halves, pecan halves': 100,
	cashews: 137,
	hazelnuts: 142,
	'macadamia nuts, macadamias': 134,
	peanuts: 146,
	'pine nuts': 142,
	pistachios: 120,
	'peanut butter, cashew butter, sunflower seed butter': 258,
	'almond butter': 250,
	tahini: 240,
	'cookie butter, biscoff spread': 288,
	'pumpkin seeds, pepitas': 129,
	'sunflower seeds': 140,
	'sesame seeds, poppy seeds': 144,
	'chia seeds': 148,
	'flaxseed, flax seeds, linseed': 168,
	'ground flaxseed, ground flax, ground flax seeds, flaxseed meal, flax meal': 100,
	'hemp seeds, hemp hearts': 160,
	'coconut, sweetened coconut flakes': 85,
	'unsweetened shredded coconut, unsweetened coconut': 53,
	'coconut flakes, coconut chips': 60,
	'raisins, sultanas': 149,
	'currants, dried cherries': 142,
	'dried cranberries': 114,
	'dates, dried figs': 149,
	'dried apricots': 128,
	prunes: 174,
	'candied ginger, crystallized ginger': 146,

	// Fruit and vegetables that are small already, or a purée
	blueberries: 148,
	raspberries: 123,
	'blackberries, strawberries': 144,
	'sliced strawberries, chopped strawberries': 166,
	cranberries: 100,
	'pumpkin puree, canned pumpkin': 245,
	applesauce: 246,
	'crushed pineapple': 249,
	'pomegranate seeds, pomegranate arils': 174,
	'corn, corn kernels, sweetcorn': 145,
	'frozen corn, frozen corn kernels': 136,
	peas: 145,
	'frozen peas': 134,
	edamame: 155,
	'canned tomatoes, crushed tomatoes': 240,
	'tomato sauce, tomato puree, passata': 245,
	'tomato paste': 262,
	'marinara, marinara sauce, pasta sauce, spaghetti sauce, salsa': 257,
	'mashed potatoes': 210,
	'mashed sweet potatoes': 240,
	olives: 142,

	// From a jar
	ketchup: 240,
	mustard: 249,
	'mayonnaise, mayo': 220,
	'barbecue sauce, bbq sauce': 279,
	'hoisin, hoisin sauce': 256,
	'oyster sauce, teriyaki sauce': 288,
	pesto: 224,
	hummus: 246,
	'miso, miso paste': 275,
	sriracha: 312,
	horseradish: 240,
	relish: 245
};

// Weights of vegetables and fruit are for chopped ones, unless the name says otherwise.
const WHOLE: Record<string, number> = {
	chocolate: 170,
	'cream cheese, mascarpone, mascarpone cheese': 227,
	'cheese, cheddar, mozzarella, monterey jack, pepper jack, gruyere, gouda, fontina, provolone, emmental': 113,
	'diced cheese, diced cheddar, diced mozzarella, diced gruyere, diced monterey jack': 132,
	'parmesan, parmesan cheese, parmigiano reggiano, pecorino, pecorino romano, romano cheese, grana padano': 100,
	'feta, feta cheese': 150,
	'blue cheese, gorgonzola, roquefort, stilton': 135,
	'cotija, cotija cheese, queso fresco': 120,
	'macaroni, elbow pasta': 122,
	'penne, rotini, fusilli': 95,
	'farfalle, bow-tie pasta, bowtie pasta': 81,
	'egg noodles': 38,
	'cooked chicken, shredded chicken, rotisserie chicken': 140,
	'diced ham, chopped ham': 138,
	tuna: 154,
	tofu: 248,

	cherries: 154,
	grapes: 151,
	apples: 110,
	'chopped apples, diced apples': 125,
	'bananas, mashed bananas': 227,
	'sliced bananas': 150,
	'mangoes, pineapple, pineapple chunks': 165,
	peaches: 154,
	'diced peaches, chopped peaches': 170,
	pears: 161,
	'sliced pears': 140,
	rhubarb: 122,
	pumpkin: 245,
	avocado: 150,
	'mashed avocado': 230,
	'watermelon, cantaloupe, honeydew': 155,

	'onions, shallots': 160,
	'sliced onions': 115,
	'scallions, green onions, spring onions': 100,
	'sliced scallions, sliced green onions, sliced spring onions': 64,
	garlic: 136,
	ginger: 96,
	leeks: 89,
	celery: 101,
	carrots: 128,
	'grated carrots': 110,
	'sliced carrots': 122,
	'bell peppers, sweet peppers, red peppers, green peppers': 149,
	'sliced bell peppers, sliced sweet peppers, sliced red peppers, sliced green peppers, jalapenos': 92,
	'snow peas, snap peas': 63,
	'green beans, string beans, okra': 100,
	'bean sprouts': 104,
	'broccoli, broccoli florets': 91,
	'cauliflower, cauliflower florets': 107,
	mushrooms: 70,
	'zucchini, courgettes': 124,
	'sliced zucchini, sliced courgettes': 113,
	'grated zucchini, grated courgettes': 135,
	cucumbers: 133,
	'sliced cucumbers': 104,
	tomatoes: 180,
	'cherry tomatoes, grape tomatoes': 149,
	'butternut squash': 140,
	potatoes: 150,
	'sweet potatoes': 133,
	cabbage: 89,
	'shredded cabbage, coleslaw mix': 70,
	'lettuce, romaine': 47,
	'iceberg lettuce': 72,
	spinach: 30,
	'kale, arugula, rocket': 21,
	'eggplant, aubergine': 82,
	asparagus: 134,
	'beets, beetroot': 136,
	'brussels sprouts': 88,
	radishes: 116,
	'turnips, parsnips': 131,
	fennel: 87,
	sauerkraut: 142,
	kimchi: 150,
	pickles: 143,
	'artichoke hearts': 168,
	parsley: 60,
	'basil, basil leaves': 24,
	'chopped basil': 42,
	'cilantro, cilantro leaves': 16,
	chives: 48
};

const POUR: Record<string, number> = {
	'water, coffee, espresso, tea': 237,
	'milk, buttermilk, kefir': 244,
	'cream, whipping cream': 239,
	'half and half': 242,
	'evaporated milk': 252,
	'coconut milk': 226,
	'coconut cream, coconut water': 240,
	oil: 218,
	'broth, stock, bouillon, consomme': 240,
	juice: 248,
	'lemon juice, lime juice': 244,
	'wine, sherry, port, marsala, vermouth, champagne, prosecco, sake': 236,
	'beer, ale, stout, lager': 237,
	'rum, vodka, whiskey, whisky, bourbon, brandy, cognac, tequila, gin': 222,
	vinegar: 239,
	'soy sauce, tamari, balsamic vinegar': 255,
	'fish sauce': 288,
	'worcestershire sauce, worcestershire': 275,
	'hot sauce, tabasco': 226,
	'vanilla, extract': 208,
	'cider, mirin, liqueur, cola, soda, ginger ale, simple syrup': 0
};

const SPOON: Record<string, number> = {
	'salt, table salt, fine salt, fine sea salt': 288,
	// A spoon of one brand's kosher salt weighs twice another's.
	'kosher salt, sea salt, coarse salt, flaky salt, rock salt': 0,
	'baking powder': 192,
	'baking soda, bicarbonate of soda, bicarb': 221,
	yeast: 149,
	'cream of tartar': 144,
	'cinnamon, ground cinnamon': 125,
	'chili powder, chilli powder': 128,
	paprika: 109,
	'pepper, black pepper, white pepper, ground pepper': 110,
	'cayenne, cayenne pepper': 85,
	'garlic powder, granulated garlic': 155,
	'onion powder': 110,
	'ground ginger': 83,
	nutmeg: 112,
	'ground cloves': 104,
	'cumin, allspice': 96,
	turmeric: 150,
	'curry powder, mustard powder, dry mustard, ground mustard, mustard seeds': 101,
	'coriander, ground coriander, coriander seeds': 80,
	'oregano, instant coffee': 48,
	'dried basil': 34,
	thyme: 43,
	rosemary: 53,
	'italian seasoning': 112,
	'gelatin, gelatine, espresso powder, instant espresso': 112,
	'matcha, matcha powder': 96,
	'zest, lemon peel, orange peel': 96,
	capers: 138,
	'spice, seasoning, masala, red pepper flakes, crushed red pepper, chili flakes, nutritional yeast, sage, dill, mint': 0
};

// These end like something above and are something else.
const UNLIKE = `cassava flour, banana flour, corn flour, millet flour, lupin flour, tigernut flour, apple butter, pumpkin butter,
	cocoa butter, garlic butter, goat cheese, fresh mozzarella, brie cheese, halloumi cheese, american cheese, hot chocolate,
	fresh yeast, sun-dried tomatoes, dried tomatoes, dried mushrooms, dried onions, fried onions, fresh thyme, fresh oregano,
	fresh rosemary, fresh coriander, coriander leaves, cream of coconut, coconut milk powder, stock powder`;

// Said before the thing, these change what a cup of it weighs. Said after it, that's done once it's measured, except
// for what nobody measures whole: "carrots, grated" are grated carrots.
const STATES = 'cooked leftover steamed dried sifted chopped diced sliced grated ground mashed crushed fresh frozen canned unsweetened soft'.split(' ');
const SAME: Record<string, string> = { cubed: 'diced', dry: 'dried', minced: 'chopped', shaved: 'sliced', shredded: 'grated', chile: 'chili', tinned: 'canned', halves: 'half', leaves: 'leaf', loaves: 'loaf' };
/** Cut up already, so a cup of it means something. */
const CUT = new Set('chopped diced sliced grated mashed crumbled cooked florets floret frozen ground pureed'.split(' '));

function singular(word: string): string {
	if (SAME[word]) return SAME[word];
	if (word.length < 4 || /(ss|us|is)$/.test(word)) return word;
	if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
	if (/(oes|ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2);
	return word.endsWith('s') ? word.slice(0, -1) : word;
}

/** The words of a name, so that two ways to write one are the same: no accents, no plurals, no hyphens. */
export function plainWords(text: string): string[] {
	return text
		.normalize('NFD')
		.replace(/[\u0300-\u036f'’`]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.split(/[^\p{L}\p{N}%]+/u)
		.filter(Boolean)
		.map(singular);
}

const BY_NAME = new Map<string, Weight>();
const learn = (names: string, cup: number, kind: Kind) => {
	for (const name of names.split(',')) BY_NAME.set(plainWords(name).join(' '), { cup, kind, name: name.trim() });
};
for (const [kind, table] of [['scoop', SCOOP], ['whole', WHOLE], ['pour', POUR], ['spoon', SPOON]] as const) for (const [names, cup] of Object.entries(table)) learn(names, cup, kind);
learn(UNLIKE, 0, 'whole');

/** Where the name of the thing ends, in "butter at room temperature" or "sugar for the top". */
const TAIL = /[,;:(*/+]| [–—-] |\b(?:for|to|at|from|with|in|cut (?:in|into|up|cross|length)|plus|until|if|such|like|about|as|each|per|without|that|which|of (?:your )?choice)\b/i;
/** What can still stand behind the name. */
const AFTER = new Set('softened melted sifted chilled cold cool warm hot lukewarm chopped diced sliced grated crumbled packed divided toasted roasted drained rinsed peeled pitted crushed optional beaten thawed cooked uncooked dried unsalted salted sweetened unsweetened leaf floret piece chunk'.split(' '));

function lookUp(words: string[]): Weight | null {
	const states = STATES.filter((s) => words.includes(s));
	for (let left = words; left.length; left = left.slice(0, -1)) {
		for (let from = 0; from < left.length; from++) {
			const end = left.slice(from).join(' ');
			for (const name of [...states.map((s) => `${s} ${end}`), end]) {
				const found = BY_NAME.get(name);
				if (found) return packed(words, found);
			}
		}
		if (!AFTER.has(left[left.length - 1])) return null;
	}
	return null;
}

/** Brown sugar is always packed. How much goes in a packed cup of leaves is anyone's guess. */
const packed = (words: string[], found: Weight): Weight => (words.includes('packed') && !/sugar|muscovado/.test(found.name) ? { ...found, cup: 0 } : found);

/** "boneless, skinless chicken thighs": the first comma isn't the end of the name. */
const ADJECTIVES = /^(?:(?:boneless|skinless|bone-in|skin-on|large|medium|small|ripe|fresh|firm|lean|raw|dry|cold|warm|hot|unsalted|unsweetened|packed|peeled|pitted|shelled|canned|frozen|chopped|good|crusty|thick|thin|low-sodium|full-fat)\s*,\s*)+(?=\p{L})/iu;

/** The name of the thing, without how it's cut and what it's for. */
export function nameOf(item: string): string {
	const text = item.trim().replace(/^of\s+/i, '').replace(ADJECTIVES, '');
	const cut = TAIL.exec(text);
	return cut && cut.index > 0 ? text.slice(0, cut.index).trim() : text;
}

/** What an ingredient weighs, by its name as it's written in the recipe, or null if that isn't known. */
export function weightOf(item: string): Weight | null {
	// "chicken or vegetable broth", "walnuts or pecans": fine if it doesn't matter which one it is.
	const names = nameOf(item).split(/\s+(?:or|and\/or)\s+/i).map(plainWords).filter((w) => w.length);
	const last = names.length ? lookUp(names[names.length - 1]) : null;
	if (!last) return null;
	for (const words of names.slice(0, -1)) {
		const one = lookUp(words) ?? lookUp([...words, names[names.length - 1].at(-1)!]);
		if (one?.kind !== last.kind) return null;
		if (last.kind !== 'pour' && (!one.cup || !last.cup || Math.abs(one.cup / last.cup - 1) > 0.08)) return null;
	}
	if (last.kind !== 'whole' || names.length > 1) return last;
	const later = plainWords(item.slice(item.indexOf(',') + 1));
	return STATES.filter((s) => later.includes(s)).map((s) => lookUp([s, ...names[0]])).find((w) => w?.cup) ?? last;
}

/** Whether it's something that's cut up already, as the recipe says it: "grated carrots", "carrots, grated". */
export const isCut = (item: string) => plainWords(item).some((w) => CUT.has(w));
