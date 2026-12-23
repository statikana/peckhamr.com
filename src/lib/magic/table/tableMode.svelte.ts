/** Dark or light, shared by the table and the lobby and remembered on this device. */
const KEY = 'magic-table-theme';

function stored(): 'dark' | 'light' {
	try {
		return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
	} catch {
		return 'dark';
	}
}

export const tableMode = $state<{ value: 'dark' | 'light' }>({ value: stored() });

export function switchTableMode(): void {
	tableMode.value = tableMode.value === 'dark' ? 'light' : 'dark';
	try {
		localStorage.setItem(KEY, tableMode.value);
	} catch {}
}
