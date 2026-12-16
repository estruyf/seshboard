/*
 * What Seshboard starts for a canvas: `runner <sdk> <canvas.mjs>`, as Node (the app's own binary). It hands the canvas
 * `@seshboard/canvas` (the SDK next to it, so a canvas installs nothing) and then loads the canvas's file. Run by hand
 * the same way (canvas_guide prints the command), the canvas runs on its own and prints its page's address.
 */
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const [sdk, entry] = process.argv.slice(2);
if (!sdk || !entry) {
  console.error('Usage: runner <sdk> <canvas.mjs>');
  process.exit(2);
}
const sdkUrl = pathToFileURL(sdk).href;
// The SDK finds the canvas's folder by it (its own data folder when it runs on its own): argv[1] is this runner.
process.env.SESHBOARD_CANVAS_ENTRY = entry;
registerHooks({
  resolve: (specifier, context, next) => (specifier === '@seshboard/canvas' ? { url: sdkUrl, shortCircuit: true } : next(specifier, context)),
});
try {
  await import(pathToFileURL(entry).href);
} catch (error) {
  process.send?.({ type: 'log', level: 'error', message: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  console.error(error);
  process.exit(1);
}
