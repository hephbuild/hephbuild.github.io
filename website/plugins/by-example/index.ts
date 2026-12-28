import path from 'node:path';
import type { Plugin } from '@docusaurus/types';
import { EXAMPLES_DIR } from './examples';
import { writePages } from './pages';

/**
 * Heph by example: /docs/by-example, generated from website/by-example/*.json.
 *
 * The pages are written when the plugin starts, before the docs plugin looks for
 * them, and again when an example changes under the dev server.
 */
export default function byExamplePlugin(): Plugin<void> {
  writePages();
  return {
    name: 'by-example',
    getPathsToWatch: () => [path.join(EXAMPLES_DIR, '*.json')],
    loadContent: async () => writePages(),
  };
}
