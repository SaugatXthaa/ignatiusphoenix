#!/bin/sh
# Task 374/382: rebuild public/formatter-engine.js — the browser preview
# bundle shipping the REAL AIOStreams engine (src/utils/aioformatter/).
# Run this whenever any src/utils/aioformatter file, nativeCardBuilders.js,
# the shared preview samples, or the bundle entry change, and bump
# FORMATTER_ENGINE_URL's ?v= in public/configure.js. The task374 fixture
# battery differentially proves the bundle renders byte-identically to the
# server endpoint, so a stale bundle cannot ship silently. (The old
# formatter.cjs reference is retired — that engine was deleted in Task 382.)
set -e
cd "$(dirname "$0")/.."
bun x esbuild src/utils/formatterBundleEntry.js \
  --bundle --platform=browser --format=iife \
  --global-name=PhoenixFormatterEngine --minify \
  --outfile=public/formatter-engine.js
echo "built public/formatter-engine.js ($(wc -c < public/formatter-engine.js) bytes)"
