import { env } from '../server/platform/services.ts';

export function getBackendUrl(): string {
	return env('UMFLOW_BACKEND_URL').trim().replace(/\/+$/, '');
}

export async function tryProxyToUmflow(
	apiPath: string,
	init?: RequestInit
): Promise<Response | null> {
	const base = getBackendUrl();
	if (!base) return null;

	try {
		const upstream = await fetch(`${base}${apiPath}`, {
			...init,
			signal: AbortSignal.timeout(8_000)
		});
		if (upstream.ok) {
			return new Response(upstream.body, {
				status: upstream.status,
				headers: {
					'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json'
				}
			});
		}
	} catch {
		// Fall back seamlessly to the embedded catalog bundle on edge
	}
	return null;
}
