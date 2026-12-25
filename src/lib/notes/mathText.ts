/** Signs for LaTeX commands, for one-line snippets where nothing renders math. */
const SIGNS: Record<string, string> = Object.fromEntries(
	`oint ∮|iint ∬|int ∫|sum Σ|prod Π|partial ∂|nabla ∇|infty ∞|cdot ·|times ×|pm ±|leq ≤|le ≤|geq ≥|ge ≥|neq ≠|ne ≠|approx ≈|sim ~|equiv ≡|propto ∝|in ∈|sqrt √|hbar ħ|ell ℓ|dagger †|otimes ⊗|oplus ⊕|langle ⟨|rangle ⟩|vert ||rightarrow →|to →|longrightarrow →|Rightarrow ⇒|implies ⇒|leftarrow ←|downarrow ↓|uparrow ↑|ldots …|cdots …|dots …|circ °|alpha α|beta β|gamma γ|Gamma Γ|delta δ|Delta Δ|epsilon ε|varepsilon ε|zeta ζ|eta η|theta θ|Theta Θ|kappa κ|lambda λ|Lambda Λ|mu μ|nu ν|xi ξ|pi π|rho ρ|sigma σ|Sigma Σ|tau τ|phi φ|varphi φ|Phi Φ|chi χ|psi ψ|Psi Ψ|omega ω|Omega Ω`
		.split('|')
		.map((s) => s.split(' ') as [string, string])
		.concat([['vert', '|']])
);
const NAMES = new Set('sin cos tan ln log exp lim max min sinh cosh arcsin arccos arctan det'.split(' '));

/** "$\\frac{\\partial E}{\\partial x} = -\\vec{B}$" as "∂E/∂x = -B". Text without math stays as it is. */
export function mathText(s: string): string {
	if (!/\$|\\[A-Za-z]/.test(s)) return s;
	let t = s;
	for (let i = 0; i < 3; i++) {
		t = t
			.replace(/\\(?:vec|hat|bar|tilde|dot|ddot|overline|underline|mathbf|mathrm|mathcal|mathbb|boldsymbol|text|textbf|operatorname)\s*\{([^{}]*)\}/g, '$1')
			.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
			.replace(/([_^])\{([^{}]*)\}/g, '$1$2');
	}
	return t
		.replace(/\\([A-Za-z]+)\s?/g, (_, name: string) => SIGNS[name] ?? (NAMES.has(name) ? `${name} ` : ''))
		.replace(/\$+|\\[,;!: ]|[{}]/g, ' ')
		.replace(/\\/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}
