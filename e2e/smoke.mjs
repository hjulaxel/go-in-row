// Smoke crawl: every route renders without console errors. Screenshots land in
// e2e/artifacts/. Usage: npm run build && node e2e/smoke.mjs
import { launch, person, shot, startServer } from './lib.mjs';

const ROUTES = [
  ['/', 'home'],
  ['/watch', 'watch'],
  ['/analysis', 'analysis'],
  ['/learn', 'learn'],
  ['/learn/rules', 'rules'],
  ['/learn/tutorial', 'tutorial'],
  ['/learn/faq', 'faq'],
  ['/puzzles', 'puzzles'],
  ['/puzzles/daily', 'puzzle-daily'],
  ['/puzzles/rush', 'puzzle-rush'],
  ['/about', 'about'],
  ['/login', 'login'],
  ['/signup', 'signup'],
  ['/leaderboard', 'leaderboard'],
  ['/settings', 'settings'],
  ['/friends', 'friends'],
  ['/@/Kestrel', 'profile-bot'],
  ['/game/doesnotexist', 'game-404'],
  ['/nope', 'not-found'],
];

const server = await startServer({ HOUSE_BOTS: 'true' });
const browser = await launch();
const errors = [];
try {
  const p = await person(browser, server.url, 'visitor');
  for (const [route, name] of ROUTES) {
    await p.page.goto(route, { waitUntil: 'networkidle' });
    await p.page.waitForTimeout(600);
    await shot(p.page, `smoke-${name}.png`);
  }
  // Mobile layout of the home page.
  await p.page.setViewportSize({ width: 380, height: 800 });
  await p.page.goto('/', { waitUntil: 'networkidle' });
  await p.page.waitForTimeout(800);
  await shot(p.page, 'smoke-home-mobile.png');
  // /game/doesnotexist is a deliberate 404: the browser logs the failed request.
  errors.push(...p.errors.filter((e) => !/status of 404 .*\/api\/games\/doesnotexist/.test(e)));
} finally {
  await browser.close();
  await server.stop();
}
const serverErrors = server.logs.join('').split('\n').filter((l) => /error|unhandled/i.test(l));
console.log(`console errors: ${errors.length}`);
for (const e of errors) console.log('  ' + e);
console.log(`server error lines: ${serverErrors.length}`);
for (const e of serverErrors.slice(0, 30)) console.log('  ' + e);
process.exit(errors.length ? 1 : 0);
