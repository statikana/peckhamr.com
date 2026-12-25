/**
 * The request being answered (hooks.server.ts puts it here), for code far from the route that only
 * wants to write down who asked: status/activity.ts. What may be done is still decided from the
 * request a route hands over, never from this.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export const currentRequest = new AsyncLocalStorage<Request>();
