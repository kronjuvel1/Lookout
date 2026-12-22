// Type-checking help for the dashboard (npm run typecheck); nothing here ships to the browser.
// The pages look elements up by CSS selector and use them as HTML elements, and read event
// targets as elements. Saying so once here keeps the code free of casts.
interface Element {
  focus(options?: FocusOptions): void;
  tabIndex: number;
  dataset: DOMStringMap;
  hidden: boolean;
  style: CSSStyleDeclaration;
  content?: string;
  disabled?: boolean;
}
interface EventTarget {
  closest(selectors: string): Element | null;
  matches(selectors: string): boolean;
  dataset: DOMStringMap;
  id: string;
  value: string;
}
// The landing page's optional animation library (public/vendor/gsap).
interface Window { gsap?: any; ScrollTrigger?: any }
// Intl.Locale week information, which TypeScript's types don't have yet.
declare namespace Intl {
  interface Locale { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } }
}
