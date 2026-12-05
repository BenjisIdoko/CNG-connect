import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoogleSignInButton } from './GoogleSignInButton';

describe('GoogleSignInButton', () => {
  const html = renderToStaticMarkup(<GoogleSignInButton onClick={() => undefined} />);

  it('says Continue with Google, with the Google mark hidden from screen readers', () => {
    expect(html).toContain('Continue with Google');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it('is a plain button with a comfortable tap target, so it never submits the email form', () => {
    expect(html).toContain('type="button"');
    expect(html).toMatch(/min-h-\[52px\]/);
  });

  it('shows that it is opening Google and cannot be tapped twice', () => {
    const busy = renderToStaticMarkup(<GoogleSignInButton busy onClick={() => undefined} />);
    expect(busy).toContain('Opening Google…');
    expect(busy).toContain('disabled=""');
  });
});
