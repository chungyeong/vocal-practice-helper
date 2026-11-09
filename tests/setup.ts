import 'fake-indexeddb/auto';

// jsdom has no window scrolling and reports every call; a tab switch scrolls to the top (redesign §4 R1-4), so the
// jsdom window takes the call silently. A test that checks the scroll stubs scrollTo itself.
if (typeof window !== 'undefined') {
  window.scrollTo = () => undefined;
}
