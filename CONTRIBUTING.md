# Contributing

Thank you for looking. Open HeyClicky is small on purpose, and changes that keep it that way are the easiest to take in.

## Set up

```sh
git clone https://github.com/SmokeyHarvey/open-heyclicky.git
cd open-heyclicky
npm install
npm start          # on a Mac with Rust: builds and opens the on-screen layer
npm start -- --web # anywhere: the browser page
```

## Before you open a pull request

```sh
npm run typecheck
npm test
npm run build
```

The Mac layer is Rust in `apps/mac/src-tauri`. `cargo check --release` there must pass too.

## What helps most

- Bug reports with the last lines of `~/.heyclicky/layer.log`, with anything private removed.
- The on-screen layer for Windows and Linux. The engine and the server already run there; only the clear window, the key and the picture of the circled area are missing.
- Better drawing plans. The prompts live in `packages/look-engine/src/prompts`. A change there needs a before and after example in the pull request.
- Models for the free library in `models/`. Only public domain or CC0 files, listed in `models/CREDITS.md` with their source.

## Words

Text people see is plain and short. No dashes as punctuation, no provider names in error messages, no jargon when an ordinary word will do. Comments say why, not what.

## Licence

By contributing you agree that your contribution is licensed under the GNU Affero General Public License v3.0, like the rest of the project.
