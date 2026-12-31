import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitNoun, headingOf, readIngredient, written, type Part, type Way } from './ingredient.ts';

const way = (w: Way) => `${+w.min.toFixed(3)}${w.max > w.min ? `~${+w.max.toFixed(3)}` : ''}${w.how ? ` ${w.how}` : ''}${w.unit ? ` ${w.unit}` : ''}`;
/** "{1.5 cup = 190 g} flour": the amounts as they were read, "stays" for the size of a can, "of one" for a weight that becomes "each". */
const reading = (parts: Part[]) => parts.map((p) => (typeof p === 'string' ? p : `{${p.ways.map(way).join(' = ')}${p.scales ? '' : p.ofOne ? ' of one' : ' stays'}}`)).join('');

const LINES: [string, string][] = [
	['1 1/2 cups (190g) all-purpose flour, sifted', '{1.5 cup = 190 g} all-purpose flour, sifted'],
	['190g (1 1/2 cups) all-purpose flour', '{190 g = 1.5 cup} all-purpose flour'],
	['2 cups minus 2 tablespoons cake flour (8 ½ ounces)', '{1.875 cup} cake flour ({8.5 oz})'],
	['approx. 375 grams clementines (approx. 4)', 'approx. {375 g} clementines (approx. {4})'],
	['1/2- 1 1/2 tablespoons Sichuan peppercorns', '{0.5~1.5 tbsp} Sichuan peppercorns'],
	['1kg ripe tomatoes or 2 x 400g tins of chopped tomatoes', '{1 kg} ripe tomatoes or {2} x {400 g stays} tins of chopped tomatoes'],
	['1 to 1 1/2 ounces gelatin (4 to 6 packets; 30 to 45g)', '{1~1.5 oz} gelatin ({4~6} packets; {30~45 g})'],
	['2 garlic cloves finely chopped (Note 4)', '{2} garlic cloves finely chopped (Note 4)'],
	['200g/7oz caster sugar', '{200 g = 7 oz} caster sugar'],
	['1 cup plus 2 tablespoons (270 g) sugar', '{1.125 cup = 270 g} sugar'],
	['2-3 cloves garlic', '{2~3} cloves garlic'],
	['2 (14.5 oz) cans diced tomatoes', '{2} ({14.5 oz stays}) cans diced tomatoes'],
	['1 (14.5-ounce) can diced tomatoes, drained', '{1} ({14.5 oz stays}) can diced tomatoes, drained'],
	['1 x 400g tin chopped tomatoes', '{1} x {400 g stays} tin chopped tomatoes'],
	['one 9-inch pie crust', '{1} 9-inch pie crust'],
	['Juice of 1 lemon', 'Juice of {1} lemon'],
	['1 lemon, juiced (about 3 tablespoons)', '{1} lemon, juiced (about {3 tbsp})'],
	['Salt to taste', 'Salt to taste'],
	['a pinch of salt', '{1}pinch of salt'],
	['A handful of basil leaves', '{1}handful of basil leaves'],
	['1 pound (450 g) ground beef', '{1 lb = 450 g} ground beef'],
	['1 large egg, beaten', '{1} large egg, beaten'],
	['3 eggs plus 1 egg yolk', '{3} eggs plus {1} egg yolk'],
	['1/2 cup (1 stick) unsalted butter, softened', '{0.5 cup = 1 stick} unsalted butter, softened'],
	['1 stick (4 ounces) butter', '{1 stick = 4 oz} butter'],
	['8 tablespoons (1 stick; 113 g) butter', '{8 tbsp = 1 stick = 113 g} butter'],
	['8 ounces cream cheese (1 block), room temperature', '{8 oz} cream cheese ({1} block), room temperature'],
	['1 package (8 oz) cream cheese', '{1} package ({8 oz stays}) cream cheese'],
	['1 8-ounce package cream cheese', '{1} {8 oz stays} package cream cheese'],
	['Two 15-ounce cans black beans', '{2} {15 oz stays} cans black beans'],
	['4 boneless, skinless chicken breasts (about 1 1/2 pounds)', '{4} boneless, skinless chicken breasts (about {1.5 lb})'],
	['4 chicken breasts (6 oz each)', '{4} chicken breasts ({6 oz stays} each)'],
	['4 salmon fillets (6 oz)', '{4} salmon fillets ({6 oz stays})'],
	['1 (3 to 4 pound) whole chicken', '{1} ({3~4 lb stays}) whole chicken'],
	['1 whole chicken (3 to 4 pounds)', '{1} whole chicken ({3~4 lb of one})'],
	['2 to 3 tablespoons olive oil', '{2~3 tbsp} olive oil'],
	['1/4 teaspoon each salt and pepper', '{0.25 tsp} each salt and pepper'],
	['1 heaping cup spinach', '{1 heaping cup} spinach'],
	['1 packed cup brown sugar', '{1 packed cup} brown sugar'],
	['1 cup packed brown sugar', '{1 cup} packed brown sugar'],
	['1-inch piece of ginger, peeled and grated', '{1}1-inch piece of ginger, peeled and grated'],
	['1 2-inch piece ginger', '{1} 2-inch piece ginger'],
	['1 (2 1/4 teaspoon) packet active dry yeast', '{1} ({2.25 tsp stays}) packet active dry yeast'],
	['2 1/4 teaspoons (1 packet) instant yeast', '{2.25 tsp} ({1} packet) instant yeast'],
	['1 bunch scallions, thinly sliced (about 1 cup)', '{1} bunch scallions, thinly sliced (about {1 cup})'],
	['1 small onion, diced (1 cup)', '{1} small onion, diced ({1 cup})'],
	['10 ounces (about 2 1/2 cups) flour', '{10 oz = 2.5 cup} flour'],
	['1 quart (4 cups) chicken stock', '{1 quart = 4 cup} chicken stock'],
	['¾ cup + 2 tbsp milk', '{0.875 cup} milk'],
	['1¼ lbs. ground turkey', '{1.25 lb} ground turkey'],
	['1 T. soy sauce', '{1 tbsp} soy sauce'],
	['1 t salt', '{1 tsp} salt'],
	['2 Tbs butter', '{2 tbsp} butter'],
	['1 dl milk', '{1 dl} milk'],
	['500 ml/18 fl oz/2 cups stock', '{500 ml = 18 floz = 2 cup} stock'],
	['1 litre / 1¾ pints water', '{1 l = 1.75 pint} water'],
	['1 tin (400 g) coconut milk', '{1} tin ({400 g stays}) coconut milk'],
	['Zest of 1 orange and juice of 2', 'Zest of {1} orange and juice of {2}'],
	['5-6 medium potatoes (about 2 lb / 900 g)', '{5~6} medium potatoes (about {2 lb = 900 g})'],
	['About 3 cups vegetable oil, for frying', 'About {3 cup} vegetable oil, for frying'],
	['1 cup flour, plus more for dusting', '{1 cup} flour, plus more for dusting'],
	['1 tablespoon plus 1 teaspoon kosher salt', '{1.333 tbsp} kosher salt'],
	['1 and 1/2 cups (188g) all-purpose flour', '{1.5 cup = 188 g} all-purpose flour'],
	['2 and 1/4 teaspoons (1 standard packet) yeast', '{2.25 tsp} ({1} standard packet) yeast'],
	['3/4 cup (1.5 sticks; 170g) unsalted butter', '{0.75 cup = 1.5 stick = 170 g} unsalted butter'],
	['3 Tablespoons (45ml) milk', '{3 tbsp = 45 ml} milk'],
	['1 large egg + 1 egg yolk, at room temperature', '{1} large egg + {1} egg yolk, at room temperature'],
	['one 15-ounce can pumpkin puree*', '{1} {15 oz stays} can pumpkin puree*'],
	['½ of a lemon', '{0.5} lemon'],
	['half a lemon', '{0.5} lemon'],
	['half an onion', '{0.5} onion'],
	['a quarter of a cabbage', '{0.25} cabbage'],
	['a few sprigs of thyme', 'a few sprigs of thyme'],
	['1 dozen eggs', '{1} dozen eggs'],
	['1 (9-inch) unbaked pie crust', '{1} (9-inch) unbaked pie crust'],
	['1 1/2 to 2 cups water', '{1.5~2 cup} water'],
	['1-1/2 cups sugar', '{1.5 cup} sugar'],
	['2 cups/475 milliliters whole milk', '{2 cup = 475 ml} whole milk'],
	['6 tablespoons/85 grams unsalted butter (¾ stick)', '{6 tbsp = 85 g} unsalted butter ({0.75 stick})'],
	['1/2 cup grated Parmesan (about 2 ounces)', '{0.5 cup} grated Parmesan (about {2 oz})'],
	['3 pounds 6 ounces beef chuck', '{3.375 lb} beef chuck'],
	['2 pounds, 4 ounces potatoes', '{2.25 lb} potatoes'],
	['25g butter', '{25 g} butter'],
	['1tsp vanilla', '{1 tsp} vanilla'],
	['1 level tsp baking powder', '{1 tsp} baking powder'],
	['1 heaped tbsp cornflour', '{1 heaped tbsp} cornflour'],
	['1 cm piece of ginger', '{1}1 cm piece of ginger'],
	['thumb-sized piece of ginger', '{1}thumb-sized piece of ginger'],
	['5cm/2in piece of ginger', '{1}5cm/2in piece of ginger'],
	['7 oz. (1 bag) tortilla chips', '{7 oz} ({1} bag) tortilla chips'],
	['1/2 medium head cabbage', '{0.5} medium head cabbage'],
	['0.5 tsp salt', '{0.5 tsp} salt'],
	['1,5 l water', '{1.5 l} water'],
	['1,000 g flour', '{1000 g} flour'],
	['2 pounds 80/20 ground beef', '{2 lb} 80/20 ground beef'],
	['1 cup 2% milk', '{1 cup} 2% milk'],
	['1 cup 00 flour', '{1 cup} 00 flour'],
	['1 lb. 26-30 count shrimp', '{1 lb} 26-30 count shrimp'],
	['1 large (about 8 oz) sweet potato', '{1} large (about {8 oz stays}) sweet potato'],
	['4 (4- to 6-oz.) salmon fillets', '{4} ({4~6 oz stays}) salmon fillets'],
	['1 (3- to 4-lb.) pork shoulder', '{1} ({3~4 lb stays}) pork shoulder'],
	['½ (12-oz.) package bacon', '{0.5} ({12 oz stays}) package bacon'],
	['1/2 cup (120ml) warm water (between 100-110°F, 38-43°C)', '{0.5 cup = 120 ml} warm water (between 100-110°F, 38-43°C)'],
	['1 cup (8 ounces/225g) cream cheese', '{1 cup = 8 oz = 225 g} cream cheese'],
	['Flour, 2 cups', 'Flour, {2 cup}'],
	['Butter 100g', 'Butter {100 g}'],
	['Granulated sugar – 1 cup', 'Granulated sugar – {1 cup}'],
	['1 - 8 oz package cream cheese', '{1} - {8 oz stays} package cream cheese'],
	['2 - 15 oz cans chickpeas', '{2} - {15 oz stays} cans chickpeas'],
	['6 oz cream cheese (3/4 of an 8 oz package)', '{6 oz} cream cheese ({0.75} {8 oz stays} package)'],
	['1 cup or 240 ml milk', '{1 cup = 240 ml} milk'],
	['1 tablespoon fresh or 1 teaspoon dried oregano', '{1 tbsp} fresh or {1 tsp} dried oregano'],
	['2 or 3 lemons', '{2~3} lemons'],
	['1 cup to 1 1/2 cups broth', '{1~1.5 cup} broth'],
	['450g-500g potatoes', '{450~500 g} potatoes'],
	['1 cinnamon stick', '{1} cinnamon stick'],
	['2 cinnamon sticks', '{2} cinnamon sticks'],
	['1 t-bone steak', '{1} t-bone steak'],
	['a 1-inch knob of ginger', '{1}1-inch knob of ginger'],
	['1 teaspoon vanilla (or 1/2 teaspoon almond extract)', '{1 tsp} vanilla (or {0.5 tsp} almond extract)'],
	['3 cups diced onion (2 medium)', '{3 cup} diced onion ({2} medium)'],
	['Freshly ground black pepper', 'Freshly ground black pepper'],
	['For the sauce:', 'For the sauce:'],
	['1/4 cup fresh lemon juice (from 2 lemons)', '{0.25 cup} fresh lemon juice (from {2} lemons)'],
	['2 pounds chicken thighs, cut into 2-ounce pieces', '{2 lb} chicken thighs, cut into {2 oz stays} pieces'],
	['2 cans (15 oz each) chickpeas, rinsed', '{2} cans ({15 oz stays} each) chickpeas, rinsed'],
	['1 (750-ml) bottle red wine', '{1} ({750 ml stays}) bottle red wine'],
	['4 cups water, divided (3 1/2 cups + 1/2 cup)', '{4 cup} water, divided ({3.5 cup} + {0.5 cup})'],
	['2 large eggs (100 g)', '{2} large eggs ({100 g})'],
	['1/2 teaspoon salt (or to taste)', '{0.5 tsp} salt (or to taste)'],
	['2 tablespoons butter or olive oil', '{2 tbsp} butter or olive oil'],
	['▢ 1 cup rice', '{1 cup} rice'],
	['2 medium shallots, finely chopped (about ½ cup)', '{2} medium shallots, finely chopped (about {0.5 cup})'],
	['1 28-oz. can whole peeled tomatoes', '{1} {28 oz stays} can whole peeled tomatoes'],
	['1 Tbsp. Diamond Crystal or 1½ tsp. Morton kosher salt', '{1 tbsp} Diamond Crystal or {1.5 tsp} Morton kosher salt'],
	['1 1½-lb. boneless pork loin', '{1} {1.5 lb stays} boneless pork loin'],
	['1 3½-4-lb. chicken', '{1} {3.5~4 lb stays} chicken'],
	['½ x 400g tin kidney beans', '{0.5} x {400 g stays} tin kidney beans'],
	['large handful coriander, chopped', '{1}large handful coriander, chopped'],
	['small pack parsley', '{1}small pack parsley'],
	['juice 1 lemon', 'juice {1} lemon'],
	['zest and juice 1 lime', 'zest and juice {1} lime'],
	['2 red chillies, deseeded', '{2} red chillies, deseeded'],
	['1.5 litres/2½ pints water', '{1.5 l = 2.5 pint} water'],
	['100ml/3½fl oz milk', '{100 ml = 3.5 floz} milk'],
	['1 (.25 ounce) package active dry yeast', '{1} ({0.25 oz stays}) package active dry yeast'],
	['1 ½ (8 ounce) packages cream cheese', '{1.5} ({8 oz stays}) packages cream cheese'],
	['8 ounces, weight Cream Cheese', '{8 oz}, weight Cream Cheese'],
	['1 (15-ounce) can chickpeas or 1 1/2 cups cooked chickpeas', '{1} ({15 oz stays}) can chickpeas or {1.5 cup} cooked chickpeas'],
	['1 3/4 cups plus 2 tablespoons (8 1/2 ounces) bread flour', '{1.875 cup = 8.5 oz} bread flour'],
	['500g/1lb 2oz strong white flour', '{500 g = 1.125 lb} strong white flour'],
	['7g sachet fast-action dried yeast', '{1}{7 g stays} sachet fast-action dried yeast'],
	['400g tin chopped tomatoes', '{1}{400 g stays} tin chopped tomatoes'],
	['8-ounce package cream cheese', '{1}{8 oz stays} package cream cheese'],
	['1 cup, packed, light brown sugar', '{1 cup}, packed, light brown sugar'],
	['one-half cup water', '{0.5 cup} water'],
	['1 1/4-oz. envelope active dry yeast', '{1}{0.25 oz stays} envelope active dry yeast'],
	['Two 1/4-oz. envelopes gelatin', '{2} {0.25 oz stays} envelopes gelatin'],
	['3 ripe bananas (about 1 and 1/2 cups mashed)', '{3} ripe bananas (about {1.5 cup} mashed)'],
	['16 ounces (4 cups) shredded mozzarella', '{16 oz = 4 cup} shredded mozzarella'],
	['1 cup [240ml] milk', '{1 cup = 240 ml} milk'],
	['1 (14-ounce/400g) can coconut milk', '{1} ({14 oz = 400 g stays}) can coconut milk'],
	['4 boneless skinless (6-ounce) chicken breasts', '{4} boneless skinless ({6 oz stays}) chicken breasts'],
	['1 onion, 2 carrots and 1 celery stalk, chopped', '{1} onion, {2} carrots and {1} celery stalk, chopped'],
	['1 butternut squash (about 2 lb)', '{1} butternut squash (about {2 lb of one})'],
	['Oil - 2 tbsp', 'Oil - {2 tbsp}'],
	['Onion 1, finely chopped', 'Onion 1, finely chopped'],
	['1 1/3 cups (320ml/11.25 fl oz) milk', '{1.333 cup = 320 ml = 11.25 floz} milk'],
	['1 pound spinach (about 8 cups)', '{1 lb} spinach (about {8 cup})'],
	['12 (6-inch) corn tortillas', '{12} (6-inch) corn tortillas'],
	['2 cups 1-inch cubes of bread', '{2 cup} 1-inch cubes of bread'],
	['1 inch ginger, grated', '{1}1 inch ginger, grated'],
	['half a dozen eggs', '{0.5} dozen eggs'],
	['1/2 cup boiling water, plus 2 tablespoons', '{0.5 cup} boiling water, plus {2 tbsp}'],
	['1 cup sugar + 2 tbsp for sprinkling', '{1 cup} sugar + {2 tbsp} for sprinkling'],
	['2 tablespoons (30g) butter, plus 1 tablespoon for the pan', '{2 tbsp = 30 g} butter, plus {1 tbsp} for the pan'],
	['3 egg whites', '{3} egg whites'],
	['1 recipe Pie Dough', '{1} recipe Pie Dough'],
	['400g/14oz can chickpeas', '{1}{400 g = 14 oz stays} can chickpeas'],
	['2 x 400g/14oz cans chickpeas', '{2} x {400 g = 14 oz stays} cans chickpeas'],
	['1 whole nutmeg', '{1} whole nutmeg']
];

test('what is read in each line', () => {
	for (const [line, read] of LINES) assert.equal(reading(readIngredient(line).parts), read, line);
	assert.ok(LINES.length > 150);
});

test('nothing gets lost: the parts of a line are the line', () => {
	for (const [line] of LINES) assert.equal(written(readIngredient(line).parts), line.replace(/^(?:▢|-)\s/, ''), line);
	for (const odd of ['', ' ', '1', '1/', '½½', '((', '1 (', '2 x', '1-', '1 cup (', '1 cup (240', '1 1 1 cup sugar', '🍋 1 lemon', '1 ½ ½ cup'.repeat(20)]) {
		const { parts } = readIngredient(odd);
		assert.equal(written(parts), odd.trim(), odd);
	}
});

test('what it is an amount of', () => {
	for (const [line, item] of [
		['1 1/2 cups (190g) all-purpose flour, sifted', 'all-purpose flour, sifted'],
		['2 (14.5 oz) cans diced tomatoes', 'diced tomatoes'],
		['1-inch piece of ginger, peeled', 'ginger, peeled'],
		['2 x 400g/14oz cans chickpeas', 'chickpeas'],
		['1 packed cup brown sugar', 'packed brown sugar'],
		['Flour, 2 cups', 'Flour'],
		['3 cloves garlic', 'garlic'],
		['Salt to taste', 'Salt to taste']
	])
		assert.equal(readIngredient(line).item, item, line);
});

test('headings in the list', () => {
	for (const [line, heading] of [['For the sauce:', 'For the sauce'], ['**Topping:**', 'Topping'], ['FOR THE DOUGH', 'FOR THE DOUGH'], ['For the crumble', 'For the crumble'], ['## Glaze:', 'Glaze']]) assert.equal(headingOf(line), heading, line);
	for (const line of ['Salt', '1 cup flour:', 'Salt and pepper to taste', 'Oil, for the pan']) assert.equal(headingOf(line), null, line);
});

test('one can, two cans', () => {
	const fit = (text: string, many: boolean) => fitNoun(text, many).text;
	assert.equal(fit(' can diced tomatoes', true), ' cans diced tomatoes');
	assert.equal(fit(' cloves garlic', false), ' clove garlic');
	assert.equal(fit(' bay leaf, torn', true), ' bay leaves, torn');
	assert.equal(fit(' Large Eggs', false), ' Large Egg');
	assert.equal(fit(' rutabagas, cubed', false), ' rutabaga, cubed');
	assert.equal(fit(' whole wheat pastry', true), ' whole wheat pastry');
});
