/**
 * What the rig draws, and what that costs. The graphics card and the processor report their own
 * draw; everything else (board, memory, fans, disks) and the power supply's losses are a guess,
 * until someone reads a wall meter: then set RIG_POWER_BASE_W to what makes the total match at idle
 * (and RIG_POWER_RATE, dollars per kWh), both in ~/nixos/modules/rig/site/website.nix.
 */
import { env } from '../platform/services.ts';
import type { RigStatus } from './status.ts';

const BASE_W = 35;
/** A good power supply turns about 90% of what it takes into what the parts get. */
const PSU = 0.9;
/** Dollars per kWh: Ryan's bill, homelab.md. */
const RATE = 0.1816;

export interface Watts {
	gpu: number | null;
	cpu: number | null;
	/** At the wall, estimated; null without both. */
	total: number | null;
}

const num = (name: string, fallback: number) => Number(env(name)) || fallback;

export function wattsNow(rig: Pick<RigStatus, 'gpu' | 'cpu_w'>): Watts {
	const gpu = rig.gpu?.power_w ?? null;
	const cpu = rig.cpu_w ?? null;
	return { gpu, cpu, total: gpu === null || cpu === null ? null : Math.round((gpu + cpu + num('RIG_POWER_BASE_W', BASE_W)) / PSU) };
}

/** Dollars for this many watts, over this many hours (a month: 730). */
export const cost = (watts: number, hours: number) => (watts / 1000) * hours * num('RIG_POWER_RATE', RATE);
