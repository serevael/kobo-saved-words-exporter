# Kobo Words

A small Windows app that collects the words you've saved on a Kobo e-reader, adds definitions, and exports them as flashcards for [Noji](https://noji.io) or any app that takes CSV or tab-separated text.

## Install

Run `Kobo-Words-Setup-1.0.0.exe`. To make that file, see [Build the installer](#build-the-installer).

The installer isn't code-signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**. It installs for your account only and doesn't need administrator rights.

## Use

1. Plug in the Kobo and tap **Connect** on its screen. With the app open, your words appear by themselves. If the Kobo isn't found, use **Choose file…** and pick `.kobo\KoboReader.sqlite`.
2. Check the definitions. Select a word to edit it, pick another meaning, correct its book or author, or exclude it.
3. Choose **Export new words**, and save the CSV.
4. At noji.io, open your deck and use **Import Cards**.

Good to know:

- **New words only** is the default. Noji doesn't skip repeats, so the app warns you before exporting any word a second time.
- Words without a definition are held back until you write one, or tick the box to include them.
- Edits made after an export don't reach cards already in Noji.
- If a file is lost or an import fails, open **Export history**. Export that batch again, or mark it as not exported so its words join the next export.
- **Copy as text** puts one card per line on the clipboard, with a tab between word and back, for Quizlet and similar. Copying doesn't count as exporting unless you choose **Mark as exported** afterwards.
- Two spellings of one word, such as `Raucous` and `raucous,`, count as one card.

## Your data

- **The Kobo is never written to.** The app copies the database to your computer, reads the copy, and deletes it straight away. It also refuses to save exports onto the Kobo.
- **Your library** is `%APPDATA%\Kobo Words\library.sqlite`. Words are never removed from it, even if they disappear from the Kobo. Back up this file if the words matter to you. Uninstalling the app leaves it in place.
- **Definitions** come from a copy of WordNet inside the app. Words it doesn't have are looked up on Wiktionary, which receives the word and nothing else. If a definition only points at another word, as in "of or relating to a sepulchre", the meaning of that word is added from WordNet, unless it's an everyday one. Long highlights of more than four words are never sent. Wiktionary limits how fast it can be asked, so a large first import can take a minute or so to finish in the background.

## Run from source

Needs [Node.js](https://nodejs.org) 24 or newer.

```powershell
npm install
npm start
```

## Test

```powershell
npm test
npm run test:app
```

`npm test` covers importing, cleaning, definitions, and exporting. `npm run test:app` drives the real window. Both use made-up data and need neither a Kobo nor the internet.

## Build the installer

```powershell
npm run dist
```

The installer is written to `dist\`.

## How it's organised

- `src/main.js`: the app process, which finds the Kobo and saves files
- `src/core/`: the logic, with no interface code
- `src/ui/`: the window
- `src/preload.cjs`: the only bridge between the two

Built with Electron because it brings its own SQLite, so nothing has to be compiled.

Definitions: WordNet 3.1 © Princeton University, and [Wiktionary](https://en.wiktionary.org), available under CC BY-SA.
