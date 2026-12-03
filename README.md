# VocabRecap

A small web app for recapping the vocabulary you learn each day. It needs Node.js 22.

    npm install
    node server.js

Then open http://localhost:3210 in any browser on this computer. Set `PORT` to use another port.

Words and progress are saved in the SQLite file `vocabrecap.db`, created in this folder on first
run. The Backup section of the Import page downloads a copy.

**Moving words from the earlier version:** it kept them in the browser. Open `index.html` directly
in that same browser, choose "Download old words", then use Restore on the Import page at the new
address.

## Hosting on Vercel with Turso

1. Create a database at https://turso.tech and copy its URL and a read/write token.
2. Import this repository in Vercel and set the environment variables listed in `.env.example`:
   `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `APP_PASSWORD` (at least 12 characters). Deploy.
3. To move your words, use "Download backup" on the Import page of the local app, then Restore on
   the hosted one.

To use the hosted words locally too, copy `.env.example` to `.env`, fill it in, and run
`node --env-file=.env server.js`.

## Pages

- **Today**: spaced repetition, as flashcards or by typing the word from its meaning.
- **Words**: read or practise the words from today, the last 7 days, or everything.
- **Import**: load an Excel, CSV, TSV or text file, or paste a list.

## List formats

    abate - to become less strong
    abate: to become less strong
    abate,to become less strong,The storm abated.

Excel (`.xlsx`, first visible sheet) and CSV files work best with the columns
`category, word, definition, example`. With a header row the columns can be in any order, and a
`date` column (as `YYYY-MM-DD`) is optional.

## Tests

    node --test
