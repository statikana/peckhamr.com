// Global types for the server's databases and file bucket.
//
// The app was written against Cloudflare D1 and R2, so the code still says D1Database and
// R2Bucket. Those names now mean the Node implementations that actually run:
//   D1*  -> src/lib/server/sqliteD1.ts (node:sqlite). Only what it implements is declared here,
//           so calling anything else (raw(), exec(), withSession()...) is a type error.
//   R2*  -> src/lib/server/node/fsBucket.ts (files on disk with a SQLite index).

type FsBucketModule = typeof import('./lib/server/node/fsBucket.ts');

declare global {
	interface D1Meta {
		duration: number;
		size_after: number;
		rows_read: number;
		rows_written: number;
		last_row_id: number;
		changed_db: boolean;
		changes: number;
		[key: string]: unknown;
	}

	interface D1Result<T = Record<string, unknown>> {
		results: T[];
		success: true;
		meta: D1Meta;
	}

	interface D1PreparedStatement {
		bind(...values: unknown[]): D1PreparedStatement;
		first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
		all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
		run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
	}

	interface D1Database {
		prepare(query: string): D1PreparedStatement;
		/** All statements in one transaction. */
		batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
	}

	type R2Bucket = InstanceType<FsBucketModule['FsBucket']>;
	type R2Object = InstanceType<FsBucketModule['FsObject']>;
	type R2ObjectBody = InstanceType<FsBucketModule['FsObjectBody']>;
	type R2MultipartUpload = InstanceType<FsBucketModule['FsMultipartUpload']>;
	type R2UploadedPart = { partNumber: number; etag: string };
	type R2MultipartOptions = NonNullable<Parameters<R2Bucket['createMultipartUpload']>[1]>;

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

	/** Bindings tests inject through `platform.env`; production uses platform.ts. */
	interface Env {
		AUTH_DB?: D1Database;
		DRIVE_DB?: D1Database;
		NOTES_DB?: D1Database;
		MAGIC_DB?: D1Database;
		DRIVE_BUCKET?: R2Bucket;
		[key: string]: unknown;
	}
}

export {};
