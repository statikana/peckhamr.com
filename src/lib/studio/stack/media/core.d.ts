declare module '@ffmpeg/core' {
	const create: (options: object) => Promise<any>;
	export default create;
}
