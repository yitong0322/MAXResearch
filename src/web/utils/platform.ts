// Which computer the page is shown on, for the few words that differ: the keys' names, and what the computer is called.
export const onMac = (): boolean => typeof navigator === 'undefined' || !/Windows|Linux|Android/.test(navigator.userAgent);

/** A text that names keys as on the Mac: ⌘K is Ctrl+K elsewhere. */
export const withKeys = (text: string): string => (onMac() ? text : text.replace(/⌘/g, 'Ctrl+'));
