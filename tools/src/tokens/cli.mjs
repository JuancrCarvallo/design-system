#!/usr/bin/env node
// tokens: extracts Design Tokens 2025.10 files from a product's code, and validates them.
import { main } from './main.mjs';

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
