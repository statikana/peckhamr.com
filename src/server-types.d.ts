// Global types for the server's databases and file store: exactly what sqlite.ts (node:sqlite) and
// node/fileStore.ts (files on disk with a SQLite index) offer, so anything else is a type error.

type FileStoreModule = typeof import('./lib/server/platform/fileStore.ts');

declare global {
	interface QueryMeta {
		duration: number;
		size_after: number;
		rows_read: number;
		rows_written: number;
		last_row_id: number;
		changed_db: boolean;
		changes: number;
		[key: string]: unknown;
	}

	interface QueryResult<T = Record<string, unknown>> {
		results: T[];
		success: true;
		meta: QueryMeta;
	}

	interface Statement {
		bind(...values: unknown[]): Statement;
		first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
		all<T = Record<string, unknown>>(): Promise<QueryResult<T>>;
		run<T = Record<string, unknown>>(): Promise<QueryResult<T>>;
	}

	interface Database {
		prepare(query: string): Statement;
		/** All statements in one transaction. */
		batch<T = unknown>(statements: Statement[]): Promise<QueryResult<T>[]>;
	}

	type FileStore = InstanceType<FileStoreModule['FileStore']>;
	type StoredFile = InstanceType<FileStoreModule['StoredFile']>;
	type StoredFileBody = InstanceType<FileStoreModule['StoredFileBody']>;
	type PartialUpload = InstanceType<FileStoreModule['PartialUpload']>;
	type UploadedPart = { partNumber: number; etag: string };
	type PartialUploadOptions = NonNullable<Parameters<FileStore['createMultipartUpload']>[1]>;

	/** Cloudflare's per-request geo data, forwarded by the edge Worker (x-peckhamr-cf). */
	interface IncomingRequestCfProperties {
		country?: string;
		region?: string;
		city?: string;
		timezone?: string;
		colo?: string;
		asn?: number;
		[key: string]: unknown;
	}
}

export {};
