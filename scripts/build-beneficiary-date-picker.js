const { build } = require('esbuild');

build({
  entryPoints: ['client/beneficiary-date-picker.jsx'],
  outfile: 'public/js/beneficiary-date-picker.bundle.js',
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  jsx: 'automatic',
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
