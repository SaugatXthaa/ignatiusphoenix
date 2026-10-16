# Vendor buster coupling (r21)
All cross-file imports of react.mjs MUST carry the SAME ?v= buster, or the
browser treats them as two different modules and loads TWO React instances
("Cannot read properties of null (reading 'useState')" — the dispatcher lives
per-instance). When bumping the buster:
  1. public/configure.js  → ./vendor/react.mjs?v=<N> and ./vendor/react-dom-client.mjs?v=<N>
  2. public/vendor/react-dom.mjs → from"./react.mjs?v=<N>"
react-dom-client.mjs → ./react-dom.mjs and react-dom.mjs → ./scheduler.mjs
stay query-less (each has exactly one importing URL).
