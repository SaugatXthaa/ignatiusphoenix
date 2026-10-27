#!/bin/sh
# Task 374: rebuild public/formatter-engine.js — the browser preview bundle.
# Run this whenever formatter.cjs, nativeCardBuilders.js, the shared preview
# samples, or the bundle entry change, and bump FORMATTER_ENGINE_URL's ?v= in
# public/configure.js. The task374 fixture battery differentially proves the
# bundle renders byte-identically to the server endpoint, so a stale bundle
# cannot ship silently.
set -e
cd "$(dirname "$0")/.."
bun x esbuild src/utils/formatterBundleEntry.js \
  --bundle --platform=browser --format=iife \
  --global-name=PhoenixFormatterEngine --minify \
  --outfile=public/formatter-engine.js
echo "built public/formatter-engine.js ($(wc -c < public/formatter-engine.js) bytes)"
