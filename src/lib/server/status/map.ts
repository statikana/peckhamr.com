/**
 * What there is on the rig (/status/map): services, ports, timers, users, versions. The rig writes it down
 * every few minutes from its configuration and the running system (~/nixos/modules/rig/status/map.nix), so
 * nobody keeps a list. `rig-map` on the rig prints the same.
 */
import { readFile } from 'node:fs/promises';
import { env } from '../platform/services.ts';

export interface MapPort {
	port: number;
	/** Who gets to it: programs on the rig, Tailscale devices, or also the home network. */
	reach: 'rig' | 'tailnet' | 'home';
	/** Its address on Tailscale, when `tailscale serve` leads there. */
	address?: string;
	/** Only Tailscale itself may knock there from the rig. */
	root_only?: boolean;
}
export interface MapService {
	name: string;
	what: string;
	/** Always on, by the clock, or when something asks for it (also: once at the start). */
	kind: 'always' | 'timer' | 'once';
	state: string;
	since: number | null;
	user: string;
	/** The nixos modules it's in, the one that says what it is first. `da-check: module.nix` is in another repo. */
	files: string[];
	ports: MapPort[];
	/** Ports on the rig it may connect to, besides the internet. null: it isn't walled off. */
	may_reach: number[] | null;
	last?: number | null;
	next?: number | null;
}
export interface MapUser {
	name: string;
	what: string;
	signs_in: boolean;
	/** With an SSH key. */
	key: boolean;
	groups: string[];
	runs: string[];
	may_reach: number[] | null;
	files: string[];
}
export interface RigMap {
	at: number;
	services: MapService[];
	users: MapUser[];
	open_at_home: { tcp: number[]; udp: number[] };
	versions: Array<{ name: string; version: string; note?: string; since?: number }>;
}

export const readMap = (): Promise<RigMap | null> =>
	readFile(env('RIG_MAP_FILE') || '/run/rig-status/map.json', 'utf8').then(
		(s) => JSON.parse(s) as RigMap,
		() => null
	);
