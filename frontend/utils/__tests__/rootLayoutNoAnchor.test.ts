/**
 * bug-786: the root layout must not set an anchor route.
 *
 * With `unstable_settings = { initialRouteName: '(auth)' }`, expo-router built
 * every cold launch's stack from the URL with the anchor underneath the target
 * (expo-router/build/fork/getStateFromPath.js, createStateObject):
 * `/` became [(auth)/login, (tabs)]. An iOS edge swipe that reached the root
 * stack (Games after a cold launch, or Send Feedback with unsent text, whose
 * own swipe is disabled) popped the whole app to the hidden login screen and
 * lost the report text.
 *
 * This is a source-level pin, not a behaviour test: importing app/_layout.tsx
 * pulls in the tabs tree, which hangs under jest. Device behaviour is verified
 * by the 2.1.1 QA items for bug-786.
 */
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app', '_layout.tsx'), 'utf8');

test('root layout exports no unstable_settings', () => {
  expect(src).not.toMatch(/export\s+const\s+unstable_settings/);
});

test('root layout sets no initialRouteName or anchor', () => {
  expect(src).not.toMatch(/initialRouteName/);
  expect(src).not.toMatch(/\banchor\s*:/);
});
