import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mathText } from './mathText.ts';

test('formulas readable on one line', () => {
	assert.equal(mathText(String.raw`Wave Equation $\oint \vec{E} \cdot d\vec{l}$ … only true if $\phi = 0, 2\pi$`), 'Wave Equation ∮E ·dl … only true if φ= 0, 2π');
	assert.equal(mathText(String.raw`$\frac{\partial E_y}{\partial x} = -\frac{\partial B_z}{\partial t}$`), '∂E_y/∂x = -∂B_z/∂t');
	assert.equal(mathText(String.raw`$\hat{U}^{\dagger}(\alpha)\hat{a}|\alpha\rangle$ and $\sin(kx)$`), 'U^†(α)a|α⟩ and sin (kx)');
	assert.equal(mathText(String.raw`cut off: \frac{1}{2}m\omega^{2`), 'cut off: 1/2mω^ 2');
	assert.equal(mathText('if (a[0] == 1) { return; }'), 'if (a[0] == 1) { return; }', 'code is left alone');
});
