// Error bridge for InteractiveBox iframes.
// Pure string function, no Node or DOM APIs: used by the server (interactiveService) and the web
// (InteractiveBoxNode srcdoc). Injects a script, as the first thing in <head>, that forwards window.onerror and
// unhandledrejection to the parent window with
//   window.parent.postMessage({ type: 'MAXRESEARCH_SANDBOX_ERROR', boxId, message } satisfies SandboxErrorMessage, '*')
// The iframe must be rendered with sandbox="allow-scripts" only (opaque origin), so '*' is the only usable target
// origin; the web side checks event.source against the box's own iframe.

const BRIDGE_ATTR = 'data-maxresearch-bridge';
// a bridge put in before the app was renamed (data-maxpaper-bridge) is taken out as well
const EXISTING_BRIDGE_RE = /<script data-(?:maxresearch|maxpaper)-bridge[^>]*>[\s\S]*?<\/script>/gi;

/** JSON for embedding inside an inline <script>: cannot close the tag or break the line. */
function scriptSafeJson(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function errorBridgeScript(boxId: string): string {
  return (
    `<script ${BRIDGE_ATTR}>(function(){` +
    `var BOX_ID=${scriptSafeJson(boxId)};var sent=0;var lastMsg='';var lastAt=0;` +
    `function send(m){m=String(m||'Unknown error').slice(0,2000);var now=Date.now();` +
    `if(m===lastMsg&&now-lastAt<200)return;lastMsg=m;lastAt=now;if(sent>=20)return;sent++;` +
    `try{window.parent.postMessage({type:'MAXRESEARCH_SANDBOX_ERROR',boxId:BOX_ID,message:m},'*');}catch(e){}}` +
    `function describe(msg,err,line){if(err&&err.name&&err.message)return err.name+': '+err.message;` +
    `var s=String(msg||'Script error');return line?s+' (line '+line+')':s;}` +
    `window.onerror=function(msg,src,line,col,err){send(describe(msg,err,line));return false;};` +
    `window.addEventListener('error',function(e){if(e&&e.target&&e.target!==window&&e.target.tagName){` +
    `send('Failed to load '+String(e.target.tagName).toLowerCase()+(e.target.src?' '+e.target.src:''));return;}` +
    `send(describe(e&&e.message,e&&e.error,e&&e.lineno));},true);` +
    `window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;` +
    `send('Unhandled promise rejection: '+(r&&r.name&&r.message?r.name+': '+r.message:String(r)));});` +
    `})();</script>`
  );
}

/** Inject the error bridge into raw model HTML. Idempotent: an earlier bridge is replaced. */
export function wrapHtmlWithErrorBridge(rawHtml: string, boxId: string): string {
  const html = rawHtml.replace(EXISTING_BRIDGE_RE, '');
  const script = errorBridgeScript(boxId);
  const insertAfter = (re: RegExp): string | null => {
    const m = re.exec(html);
    if (!m) return null;
    const at = m.index + m[0].length;
    return html.slice(0, at) + script + html.slice(at);
  };
  return (
    insertAfter(/<head(?:\s[^>]*)?>/i) ??
    insertAfter(/<html(?:\s[^>]*)?>/i) ??
    insertAfter(/<!doctype[^>]*>/i) ??
    script + html
  );
}
