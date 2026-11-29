# Contributing to CleanAir Companion

Thank you for your interest in improving CleanAir Companion!

## Development setup

```bash
git clone https://github.com/workamannakashe-sudo/CleanAir-Companion.git
cd CleanAir-Companion
npm install
npm start
```

## Code standards

- **ES modules**: Keep modules small, single-purpose, and pure where possible (`src/aqi.js`, `src/planner.js`, `src/impact.js`, `src/validate.js`).
- **Zero `innerHTML`**: All client-side DOM updates in `public/app.js` must use `textContent`, `createElement`, and `replaceChildren`.
- **JSDoc**: Document all exported functions with `@param` and `@returns` annotations.
- **Formatting**: Follow `.editorconfig` (2-space indentation, LF line endings, UTF-8).

## Running checks & tests

Run both syntax checks and the full test suite before opening a pull request:

```bash
npm run check
npm test
```
