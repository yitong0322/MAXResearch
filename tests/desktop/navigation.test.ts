// The app window shows MaxResearch. Links to the web open in the user's browser; only the OpenRouter sign-in,
// which has to come back to this window, runs inside it.
import { describe, expect, it } from 'vitest';
import { decideNavigation, decideNewWindow } from '../../desktop/navigation';

const APP = 'http://127.0.0.1:43030';
const APP_PAGE = `${APP}/`;

describe('decideNavigation (the window is asked to go somewhere)', () => {
  it('stays in the app', () => {
    expect(decideNavigation(`${APP}/?code=abc`, APP_PAGE, APP)).toBe('allow');
    expect(decideNavigation(APP_PAGE, 'data:text/html,starting', APP)).toBe('allow');
  });

  it('lets the OpenRouter sign-in run in the window, and come back', () => {
    expect(decideNavigation('https://openrouter.ai/auth?callback_url=x', APP_PAGE, APP)).toBe('allow');
    // on the way: OpenRouter hands over to an identity provider and back
    expect(decideNavigation('https://accounts.example.com/login', 'https://openrouter.ai/auth', APP)).toBe('allow');
    expect(decideNavigation(`${APP}/?code=abc`, 'https://openrouter.ai/auth', APP)).toBe('allow');
  });

  it('sends any other web address the app links to, to the browser', () => {
    expect(decideNavigation('https://example.com/article', APP_PAGE, APP)).toBe('external');
    expect(decideNavigation('http://example.com/article', APP_PAGE, APP)).toBe('external');
    expect(decideNavigation('https://openrouter.ai.evil.example/auth', APP_PAGE, APP)).toBe('external');
    expect(decideNavigation('mailto:someone@example.com', APP_PAGE, APP)).toBe('external');
  });

  it('refuses everything else', () => {
    expect(decideNavigation('file:///etc/passwd', APP_PAGE, APP)).toBe('deny');
    expect(decideNavigation('javascript:alert(1)', APP_PAGE, APP)).toBe('deny');
    expect(decideNavigation('not a url', APP_PAGE, APP)).toBe('deny');
    // a page outside the app may not leave https, nor reach another local server
    expect(decideNavigation('http://127.0.0.1:9999/', 'https://openrouter.ai/auth', APP)).toBe('deny');
    expect(decideNavigation('file:///etc/passwd', 'https://openrouter.ai/auth', APP)).toBe('deny');
  });
});

describe('decideNewWindow (a page asks for a new window)', () => {
  it('opens the app\'s own print page in a window of the app', () => {
    expect(decideNewWindow(`blob:${APP}/0d5c7d9e-1111-2222-3333-444455556666`, APP_PAGE, APP)).toBe('allow');
    expect(decideNewWindow('about:blank', APP_PAGE, APP)).toBe('allow');
    expect(decideNewWindow(`${APP}/print`, APP_PAGE, APP)).toBe('allow');
  });

  it('opens links from the app in the browser', () => {
    expect(decideNewWindow('https://www.youtube.com/watch?v=abc', APP_PAGE, APP)).toBe('external');
    expect(decideNewWindow('http://example.com/', APP_PAGE, APP)).toBe('external');
  });

  it('lets a sign-in page open its own https popup, nothing else', () => {
    expect(decideNewWindow('https://accounts.example.com/popup', 'https://openrouter.ai/auth', APP)).toBe('allow');
    expect(decideNewWindow(`${APP}/`, 'https://openrouter.ai/auth', APP)).toBe('deny');
    expect(decideNewWindow('file:///etc/passwd', 'https://openrouter.ai/auth', APP)).toBe('deny');
  });

  it('refuses other schemes', () => {
    expect(decideNewWindow('file:///etc/passwd', APP_PAGE, APP)).toBe('deny');
    expect(decideNewWindow('blob:https://evil.example/abc', APP_PAGE, APP)).toBe('deny');
    expect(decideNewWindow('garbage', APP_PAGE, APP)).toBe('deny');
  });
});
