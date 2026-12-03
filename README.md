# VocabRecap

A small web app for recapping the vocabulary you learn each day. It needs Node.js 22.13 or
newer and no other dependencies.

    node server.js

Then open http://localhost:3210 in any browser on this computer. Set `PORT` to use another port.

Words and progress are saved in the SQLite file `vocabrecap.db`, created in this folder on first
run. The Backup section of the Import page downloads a copy.

**Moving words from the earlier version:** it kept them in the browser. Open `index.html` directly
in that same browser, choose "Download old words", then use Restore on the Import page at the new
address.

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
