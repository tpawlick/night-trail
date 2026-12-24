/** Sends the built game in dist/ to the gh-pages branch, which GitHub shows as the web page: npm run publish-site. Leaves the working files alone. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
if (!existsSync('dist/index.html')) throw new Error('Nothing built yet: npm run build');
// GitHub must not run the files through its own page builder; and three's licence asks to travel with it.
writeFileSync('dist/.nojekyll', ''); copyFileSync('node_modules/three/LICENSE', 'dist/three-LICENSE.txt');
const index = join(tmpdir(), `night-trail-index-${process.pid}`), who = { GIT_AUTHOR_NAME: 'Night Trail', GIT_AUTHOR_EMAIL: 'noreply@localhost', GIT_COMMITTER_NAME: 'Night Trail', GIT_COMMITTER_EMAIL: 'noreply@localhost' };
const git = (...a) => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', env: { ...process.env, ...who, GIT_INDEX_FILE: index } }).trim();
try {
  git('--work-tree=dist', 'add', '-A', '-f');
  const tree = git('write-tree'); let last = '';
  try { last = git('rev-parse', '--verify', '-q', 'refs/heads/gh-pages'); } catch { /* the first time */ }
  const commit = git('commit-tree', tree, ...(last ? ['-p', last] : []), '-m', `Game of ${git('log', '-1', '--format=%h %s')}`);
  git('update-ref', 'refs/heads/gh-pages', commit); console.log(git('ls-tree', '-r', '--name-only', commit));
  if (!process.argv.includes('--dry')) console.log(git('push', 'origin', 'gh-pages'));
} finally { rmSync(index, { force: true }); }
