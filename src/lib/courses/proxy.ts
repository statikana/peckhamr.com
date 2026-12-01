export function getBackendUrl(platform: App.Platform | undefined): string {
	const env = (platform as { env?: Record<string, unknown> } | undefined)?.env;
	const raw = env?.UMFLOW_BACKEND_URL;
	if (typeof raw === 'string' && raw.trim()) {
		return raw.trim().replace(/\/+$/, '');
	}
	return '';
}

export async function tryProxyToUmflow(
	platform: App.Platform | undefined,
	apiPath: string,
	init?: RequestInit
): Promise<Response | null> {
	const base = getBackendUrl(platform);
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
