// node:fs, node:path, node:url are only touched for the database file and the seed CLI.
export const mkdirSync = () => {};
export const rmSync = () => {};
export const dirname = p => p;
export const resolve = p => p;
export const join = (...p) => p.join('/');
export const fileURLToPath = u => String(u);
export const pathToFileURL = p => ({ href: `file://${p}` });
export default { mkdirSync, rmSync, dirname, resolve, join, fileURLToPath, pathToFileURL };
