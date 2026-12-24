#!/usr/bin/env node
// components: reads a product's component code and writes one guideline note per component.
import { main } from './main.mjs';

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
