# Vendor module graph (r21 → run-14 wave 4, R14-23)

The `?v=` pins were REMOVED. Every vendor import is query-less:

- `public/configure.js` imports `./vendor/react.mjs` and `./vendor/react-dom-client.mjs`
- `public/vendor/react-dom-client.mjs` imports `./react-dom.mjs`
- `public/vendor/react-dom.mjs` imports `./react.mjs` and `./scheduler.mjs`

One URL per module means the dual-React dispatcher failure ("Cannot read
properties of null (reading 'useState')") is STRUCTURALLY impossible — there
is no second URL for the browser to treat as a second module instance.

Query-less `/public/*` requests ride `express.static`'s default
`Cache-Control: public, max-age=0` + ETag revalidation, so refreshed vendor
bytes reach every client on the next page load. The old hand-edited `?v=<N>`
literals were the Task-354 stale-pinned-build class one layer down: any `?v=`
earns `immutable, max-age=604800` (src/index.js static setHeaders) with
nothing to move the pin when vendor bytes change.

DO NOT reintroduce `?v=` on any `/public/vendor/*` import. If long-cache is
ever wanted for vendor files, extend `sendConfigureHtml` to derive a
content-hash buster and rewrite the vendor specifiers at serve time (the
Task-354 pattern) instead of hand-editing literals.

(The configure.js / configure.css references in configure.html stay on the
Task-354 serve-time sha1 busters — unchanged.)
